import type { Locator, Page } from 'playwright';
import type { IrosBrowserFlow } from './iros-browser-transport.ts';
import type { IrosPageRequest } from './iros-provider.ts';

export class IrosScreenError extends Error {}

export interface IrosUniqueNumberControls {
  tab(page: Page): Locator;
  propertyNumber(page: Page): Locator;
  propertyLookup(page: Page): Locator;
  resultChoice(page: Page, input: IrosPageRequest): Locator;
  ownerChoice(page: Page): Locator | Promise<Locator>;
  ownerName(page: Page): Locator;
  confirm(page: Page): Locator;
}

export function createIrosUniqueNumberFlow(
  controls: IrosUniqueNumberControls,
  inspectSession: IrosBrowserFlow['inspectSession'],
  timeout = 2_000,
): IrosBrowserFlow {
  const options = { timeout };
  return {
    inspectSession,
    async prepareLookup(page, input) {
      const checkSession = async () => {
        input.signal?.throwIfAborted();
        if (await inspectSession(page) !== 'authenticated') throw new IrosScreenError();
        input.signal?.throwIfAborted();
      };
      await checkSession();
      await controls.tab(page).click(options);
      const number = controls.propertyNumber(page);
      await number.waitFor({ state: 'visible', ...options });
      await checkSession();
      await number.fill(input.propertyUid, options);
      const verifyNumber = async () => {
        const actual = await number.inputValue(options);
        if (actual !== input.propertyUid && actual !== input.propertyUid.replaceAll('-', '')) {
          throw new IrosScreenError();
        }
      };
      await verifyNumber();
      await checkSession();
      await controls.propertyLookup(page).click(options);
      const choice = controls.resultChoice(page, input);
      await choice.waitFor({ state: 'visible', ...options });
      await checkSession();
      await verifyNumber();
      await choice.check(options);
      const owner = await controls.ownerChoice(page);
      await owner.waitFor({ state: 'visible', ...options });
      await checkSession();
      await owner.check(options);
      const verifySelection = async () => {
        await verifyNumber();
        if (!await choice.isChecked(options) || !await owner.isChecked(options)) throw new IrosScreenError();
        await checkSession();
      };
      const name = controls.ownerName(page);
      await name.waitFor({ state: 'visible', ...options });
      await verifySelection();
      await name.fill(input.ownerName, options);
      const confirm = controls.confirm(page);
      await confirm.waitFor({ state: 'visible', ...options });
      await verifySelection();
      if (await name.inputValue(options) !== input.ownerName) throw new IrosScreenError();
      return async () => {
        input.signal?.throwIfAborted();
        await confirm.click(options);
      };
    },
  };
}
