import { setTimeout as delay } from 'node:timers/promises';
import type { Frame, Locator, Page } from 'playwright';
import type { IrosBrowserFlow } from './iros-browser-transport.ts';
import { createIrosUniqueNumberFlow, IrosScreenError, type IrosUniqueNumberControls } from './iros-unique-number-flow.ts';

// Candidates from the observed labels, not unverified WebSquare element IDs.
const title = /^부동산\s*등기\s*신청\s*사건\s*처리\s*현황$/;
const visibleText = (page: Page | Frame, name: RegExp) => page.getByText(name).filter({ visible: true });
const actions = (page: Page | Frame, name: RegExp) =>
  page.locator('a,button,[role="tab"],[role="button"],[role="menuitem"]').filter({ hasText: name, visible: true });
const propertyNumber = (page: Frame) => page.getByPlaceholder(/^부동산\s*고유번호\s*입력/)
  .or(page.getByLabel(/^부동산\s*고유번호\s*\*?$/)).and(page.locator('input:visible'));
const popup = (page: Frame) => visibleText(page, /^등기\s*신청인\s*조회$/)
  .locator('xpath=ancestor::*[not(self::body or self::html) and .//input[@type="radio"] and .//input[not(@type) or @type="text"]][1]');

const tab = (frame: Frame) => actions(frame, /^\s*고유번호\s*$/);

async function findFrame(page: Page, origin: string, locate: (frame: Frame) => Locator,
  timeout: number, signal?: AbortSignal): Promise<Frame | undefined> {
  const deadline = Date.now() + timeout;
  do {
    signal?.throwIfAborted();
    let match: Frame | undefined;
    for (const frame of page.frames()) {
      if (frame.isDetached() || new URL(frame.url()).origin !== origin) continue;
      const count = await locate(frame).count();
      if (!count) continue;
      if (match || count > 1) throw new IrosScreenError();
      match = frame;
    }
    if (match || !timeout) return match;
    await delay(100, undefined, { signal });
  } while (Date.now() < deadline);
  throw new IrosScreenError();
}

function controls(screen: Frame, getDialog: () => Promise<Frame>): IrosUniqueNumberControls {
  let dialog: Locator;
  return {
    tab: () => tab(screen),
    propertyNumber: () => propertyNumber(screen),
    propertyLookup: () => propertyNumber(screen)
      .locator('xpath=ancestor::*[not(self::body or self::html) and .//a[normalize-space(.)="조회"]][1]')
      .locator('a:visible').filter({ hasText: /^\s*조회\s*$/ }),
    resultChoice(_page, input) {
      const number = new RegExp('^\\s*' + input.propertyUid.replaceAll('-', '-?') + '\\s*$');
      return screen.locator('tr:visible, [role="row"]:visible')
        .filter({ has: screen.locator('td:visible,[role="cell"]:visible,[role="gridcell"]:visible').filter({ hasText: number }) })
        .locator('input[type="radio"]:visible,[role="radio"]:visible');
    },
    async ownerChoice() {
      dialog = popup(await getDialog());
      return dialog.getByRole('radio', { name: '소유자', exact: true });
    },
    ownerName: () => dialog.locator('input[type="text"]:visible, input:not([type]):visible'),
    confirm: () => dialog.locator('a:visible, button:visible, [role="button"]:visible')
      .filter({ hasText: /^\s*확인\s*$/ }),
  };
}

export function createIrosPortalFlow(origin: string, timeout = 8_000): IrosBrowserFlow {
  const inspectSession: IrosBrowserFlow['inspectSession'] = async page => {
    if (new URL(page.url()).origin !== origin) return 'auth_required';
    for (const frame of page.frames()) {
      if (frame.isDetached() || new URL(frame.url()).origin !== origin) continue;
      if (await visibleText(frame, /세션이?\s*만료|로그인\s*시간이?\s*만료|다시\s*로그인해/).count()) return 'session_expired';
      if (await visibleText(frame, /조회\s*횟수\s*초과|과다\s*조회/).count()) return 'rate_limited';
      if (await visibleText(frame, /보안문자|자동입력\s*방지|접근이\s*제한/).count()) return 'access_denied';
      if (await frame.locator('input[type="password"]:visible').count()) return 'auth_required';
    }
    const logout = await visibleText(page, /^로그아웃$/).count();
    return logout === 1 ? 'authenticated' : logout > 1 ? 'schema_changed' : 'auth_required';
  };
  return {
    inspectSession,
    async prepareLookup(page, input) {
      try {
        let screen = await findFrame(page, origin, tab, 0, input.signal);
        if (!screen || !await visibleText(screen, title).count()) {
          const link = actions(page, /^\s*부동산\s*등기\s*신청\s*사건(?:\s*처리\s*현황)?\s*$/);
          if (!await link.count()) {
            const menu = visibleText(page, /^등기지원\s*서비스$/);
            await menu.hover({ timeout });
            if (!await link.count()) await menu.click({ timeout });
            const submenu = actions(page, /^\s*등기\s*신청\s*사건\s*조회\s*$/);
            if (!await link.count() && await submenu.count()) await submenu.click({ timeout });
          }
          input.signal?.throwIfAborted();
          if (await inspectSession(page) !== 'authenticated') throw new IrosScreenError();
          await link.click({ timeout });
          screen = await findFrame(page, origin, tab, timeout, input.signal);
        }
        if (!screen || !await visibleText(screen, title).count()) throw new IrosScreenError();
        let dialog: Frame | undefined;
        const elements = controls(screen, async () => {
          dialog = await findFrame(page, origin, popup, timeout, input.signal);
          if (!dialog) throw new IrosScreenError();
          return dialog;
        });
        const lookup = createIrosUniqueNumberFlow(elements, async () => {
          if ([screen, dialog].some(f => f && (f.isDetached() || new URL(f.url()).origin !== origin))) {
            return 'schema_changed';
          }
          return inspectSession(page);
        }, timeout);
        return await lookup.prepareLookup(page, input);
      } catch {
        // Never forward Playwright errors containing the input or surrounding DOM.
        throw new IrosScreenError();
      }
    },
  };
}
