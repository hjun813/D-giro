import { setTimeout as delay } from 'node:timers/promises';
import { chromium, errors, type Browser, type Page, type Request, type Response } from 'playwright';
import type { IrosFailure, IrosPageReply, IrosPageRequest, IrosSessionStatus, IrosTransport } from './iros-provider.ts';
import { createIrosPortalFlow } from './iros-portal.ts';
import { loadProtectedIrosSessionState, type IrosOperatorAuthorization } from './iros-session-state.ts';
import { IrosScreenError } from './iros-unique-number-flow.ts';

export const IROS_ORIGIN = 'https://www.iros.go.kr';
// No CLI argument, account setting or environment variable can enable external automation.
export const IROS_LIVE_ENABLED = false;
export const IROS_LOOKUP_PATH = '/biz/Pr10SprtApplCsprCsInqCtrl/retrieveApplCsprCsList.do';

type SubmitLookup = () => void | Promise<void>;

export interface IrosBrowserFlow {
  inspectSession(page: Page): Promise<IrosSessionStatus>;
  prepareLookup(page: Page, input: IrosPageRequest): Promise<SubmitLookup>;
}

type LaunchOptions = {
  channel?: 'chrome' | 'msedge';
  lookupTimeoutMs?: number;
} & (
  | { mode: 'fixture'; startUrl: string; flow?: IrosBrowserFlow; headless?: boolean }
  | { mode: 'manual' }
  | { mode: 'live' }
  | { mode: 'authorized-session'; operatorSession: { storageStatePath: string; authorization: IrosOperatorAuthorization } }
);

const failure = (reason: IrosFailure): IrosPageReply => ({ kind: 'failure', reason });
const maxJsonBytes = 2_000_000;

async function readResponse(response: Response, inspectSession: () => Promise<IrosSessionStatus>): Promise<IrosPageReply> {
  const code = response.status();
  if (code === 401) return failure('session_expired');
  if (code === 403) return failure('access_denied');
  if (code === 429) return failure('rate_limited');
  if (code >= 400) return failure('server_error');
  const headers = response.headers();
  if (code >= 300 || !/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(headers['content-type'] ?? '')) {
    const session = await inspectSession();
    return failure(session === 'auth_required' ? 'session_expired'
      : session === 'authenticated' ? 'schema_changed' : session);
  }
  if (Number(headers['content-length']) > maxJsonBytes) return failure('parse_error');
  const body = await response.body();
  if (body.length > maxJsonBytes) return failure('parse_error');
  try {
    return { kind: 'json', body: JSON.parse(body.toString('utf8')) };
  } catch {
    return failure('parse_error');
  }
}

export class PlaywrightIrosTransport implements IrosTransport {
  private readonly browser: Browser;
  readonly page: Page;
  private readonly options: LaunchOptions;
  private readonly flow: IrosBrowserFlow;
  private readonly origin: string;
  private confirmedManualLogin = false;
  private stoppedStatus?: 'session_expired' | 'access_denied' | 'rate_limited';
  private lookupActive = false;

  private constructor(browser: Browser, page: Page, options: LaunchOptions, origin: string) {
    this.browser = browser;
    this.page = page;
    this.options = options;
    this.origin = origin;
    this.flow = options.mode === 'fixture' && options.flow
      ? options.flow : createIrosPortalFlow(origin, options.mode === 'fixture' ? 2_000 : 8_000);
  }

  static async launchAuthorizedSession(input: {
    storageStatePath: string;
    authorization: IrosOperatorAuthorization;
  }): Promise<PlaywrightIrosTransport> {
    return this.launchInternal({ mode: 'authorized-session', operatorSession: input });
  }

  static async launch(options: Exclude<LaunchOptions, { mode: 'authorized-session' }>): Promise<PlaywrightIrosTransport> {
    if (!['fixture', 'manual', 'live'].includes(options.mode)) throw new Error('지원하지 않는 브라우저 모드입니다.');
    return this.launchInternal(options);
  }

  private static async launchInternal(options: LaunchOptions): Promise<PlaywrightIrosTransport> {
    if (options.mode === 'live' && !IROS_LIVE_ENABLED) throw new Error('LIVE 수집은 비활성화되어 있습니다.');
    const operatorSession = options.mode === 'authorized-session' ? options.operatorSession : undefined;
    if (options.mode === 'authorized-session' && (!operatorSession || operatorSession.authorization?.origin !== IROS_ORIGIN ||
        operatorSession.authorization?.approvedByOperator !== true ||
        typeof operatorSession.authorization.approvalReference !== 'string' ||
        !operatorSession.authorization.approvalReference.trim() ||
        operatorSession.authorization.approvalReference.length > 256 ||
        !(Date.parse(operatorSession.authorization.expiresAt) > Date.now()))) {
      throw new Error('운영기관 허용 범위와 유효한 운영자 확인이 필요합니다.');
    }
    const storageState = operatorSession
      ? await loadProtectedIrosSessionState(operatorSession.storageStatePath, IROS_ORIGIN) : undefined;
    const start = options.mode === 'fixture' ? new URL(options.startUrl)
      : options.mode === 'live' || options.mode === 'authorized-session' ? new URL(IROS_ORIGIN) : undefined;
    if (options.mode === 'fixture' && (start.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(start.hostname) ||
      start.username || start.password)) {
      throw new Error('Fixture 브라우저는 루프백 HTTP 주소를 사용해야 합니다.');
    }
    const browser = await chromium.launch({
      channel: options.channel ?? 'chrome',
      headless: options.mode === 'fixture' ? options.headless ?? true : Boolean(operatorSession),
      timeout: 15_000,
    });
    try {
      const context = await browser.newContext({
        acceptDownloads: false,
        storageState,
        serviceWorkers: options.mode === 'fixture' ? 'block' : 'allow',
      });
      if (options.mode === 'fixture') {
        await context.route('**/*', route =>
          new URL(route.request().url()).origin === start.origin ? route.continue() : route.abort('blockedbyclient'));
      }
      const page = await context.newPage();
      const transport = new PlaywrightIrosTransport(browser, page, options, start?.origin ?? IROS_ORIGIN);
      if (start) await page.goto(start.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      return transport;
    } catch {
      await browser.close();
      throw new Error('브라우저 세션을 초기화하지 못했습니다.');
    }
  }

  async close(): Promise<void> {
    try {
      if (this.browser.isConnected()) await this.page.context().close();
    } finally {
      await this.browser.close();
    }
  }

  confirmManualLogin(): boolean {
    this.confirmedManualLogin = this.options.mode === 'manual' &&
      new URL(this.page.url()).origin === this.origin && !this.page.isClosed();
    return this.confirmedManualLogin;
  }

  async inspectSession(signal?: AbortSignal): Promise<IrosSessionStatus> {
    if (signal?.aborted || this.page.isClosed() || !this.browser.isConnected()) return 'schema_changed';
    if (this.stoppedStatus) return this.stoppedStatus;
    if (this.options.mode === 'manual') {
      if (!this.confirmedManualLogin) return 'auth_required';
      return new URL(this.page.url()).origin === this.origin ? 'authenticated' : 'session_expired';
    }
    try {
      if (this.options.mode === 'authorized-session') {
        if (!(Date.parse(this.options.operatorSession?.authorization.expiresAt ?? '') > Date.now()) ||
            new URL(this.page.url()).origin !== this.origin) {
          this.stoppedStatus = 'access_denied';
          return this.stoppedStatus;
        }
        const status = await this.flow.inspectSession(this.page);
        if (status === 'auth_required' || status === 'session_expired') this.stoppedStatus = 'session_expired';
        if (status === 'access_denied' || status === 'rate_limited') this.stoppedStatus = status;
        return this.stoppedStatus ?? status;
      }
      return await this.flow.inspectSession(this.page);
    } catch {
      return 'schema_changed';
    }
  }

  async waitForLogin(timeoutMs: number, signal?: AbortSignal): Promise<IrosSessionStatus> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const session = await this.inspectSession(signal);
      if (session !== 'auth_required' || Date.now() >= deadline) return session;
      try {
        await delay(Math.min(200, Math.max(0, deadline - Date.now())), undefined, { signal });
      } catch {
        return 'auth_required';
      }
    }
  }

  queryPage(input: IrosPageRequest): Promise<IrosPageReply> {
    if (this.options.mode !== 'fixture' && this.options.mode !== 'authorized-session' && !(this.options.mode === 'live' && IROS_LIVE_ENABLED)) {
      return Promise.resolve(failure('access_denied'));
    }
    if (input.page !== 1) return Promise.resolve(failure('partial_response'));
    return this.captureLookup(input.signal, () => this.flow.prepareLookup(this.page, input));
  }

  observeManualLookup(showPrompt: () => void, signal?: AbortSignal): Promise<IrosPageReply> {
    if (this.options.mode !== 'manual') return Promise.resolve(failure('access_denied'));
    return this.captureLookup(signal, () => Promise.resolve(showPrompt));
  }

  private isLookup(request: Request): boolean {
    const url = new URL(request.url());
    return request.method() === 'POST' && url.origin === this.origin && url.pathname === IROS_LOOKUP_PATH;
  }

  private async captureLookup(signal: AbortSignal | undefined, prepare: () => Promise<SubmitLookup>): Promise<IrosPageReply> {
    if (signal?.aborted) return failure('timeout');
    if (this.lookupActive) return failure('server_error');
    this.lookupActive = true;
    try {
      if (!this.browser.isConnected() || this.page.isClosed()) return failure('network_error');
      const session = await this.inspectSession(signal);
      if (signal?.aborted) return failure('timeout');
      if (session !== 'authenticated') return failure(session);

      let submit: SubmitLookup;
      try {
        submit = await prepare();
      } catch (error) {
        if (signal?.aborted) return failure('timeout');
        if (this.page.isClosed() || !this.browser.isConnected()) return failure('network_error');
        const currentSession = await this.inspectSession(signal);
        if (currentSession === 'auth_required' || currentSession === 'session_expired') {
          this.stoppedStatus = 'session_expired';
          return failure('session_expired');
        }
        if (currentSession === 'access_denied' || currentSession === 'rate_limited') {
          this.stoppedStatus = currentSession;
          return failure(currentSession);
        }
        return failure(error instanceof errors.TimeoutError || error instanceof IrosScreenError ? 'schema_changed' : 'network_error');
      }
      if (signal?.aborted) return failure('timeout');
      if (this.page.isClosed() || !this.browser.isConnected()) return failure('network_error');
      if (this.options.mode === 'authorized-session') {
        const ready = await this.inspectSession(signal);
        if (signal?.aborted) return failure('timeout');
        if (ready !== 'authenticated') return failure(ready);
      }

      const result = await new Promise<IrosPageReply>(resolve => {
        const requests = new Set<Request>();
        let finished = false;
        let responseReceived = false;
        const finish = (result: IrosPageReply) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          this.page.off('request', onRequest);
          this.page.off('response', onResponse);
          this.page.off('requestfailed', onRequestFailed);
          this.page.off('close', onClose);
          this.page.off('crash', onClose);
          this.browser.off('disconnected', onClose);
          signal?.removeEventListener('abort', onAbort);
          resolve(result);
        };
        const onRequest = (request: Request) => {
          if (!this.isLookup(request)) return;
          if (requests.size) return finish(failure('partial_response'));
          requests.add(request);
        };
        const onResponse = (response: Response) => {
          if (responseReceived || !requests.has(response.request())) return;
          responseReceived = true;
          void readResponse(response, () => this.inspectSession(signal))
            .then(finish, () => finish(failure('network_error')));
        };
        const onRequestFailed = (request: Request) => {
          if (requests.has(request)) finish(failure('network_error'));
        };
        const onClose = () => finish(failure('network_error'));
        const onAbort = () => finish(failure('timeout'));
        const timer = setTimeout(onAbort, this.options.lookupTimeoutMs ?? (this.options.mode === 'manual' ? 120_000 : 8_000));
        this.page.on('request', onRequest);
        this.page.on('response', onResponse);
        this.page.on('requestfailed', onRequestFailed);
        this.page.on('close', onClose);
        this.page.on('crash', onClose);
        this.browser.on('disconnected', onClose);
        signal?.addEventListener('abort', onAbort, { once: true });
        void Promise.resolve().then(() => { if (!finished) return submit(); })
          .catch(() => finish(failure(this.page.isClosed() ? 'network_error' : 'schema_changed')));
      });
      if (this.options.mode !== 'manual' && (result.kind === 'json' || result.reason === 'timeout')) {
        const current = await this.inspectSession(signal);
        if (current === 'auth_required' || current === 'session_expired') this.stoppedStatus = 'session_expired';
        if (current === 'rate_limited' || current === 'access_denied') this.stoppedStatus = current;
        if (this.stoppedStatus) return failure(this.stoppedStatus);
        if (result.kind === 'json' && current !== 'authenticated') return failure('schema_changed');
      }
      if (result.kind === 'failure' &&
        (result.reason === 'session_expired' || result.reason === 'access_denied' || result.reason === 'rate_limited')) {
        this.stoppedStatus = result.reason;
      }
      if (result.kind === 'failure' && result.reason === 'timeout' && this.options.mode === 'fixture') {
        // A late fixture submission must not be associated with the next lookup.
        await this.close().catch(() => {});
      }
      return result;
    } finally {
      this.lookupActive = false;
    }
  }
}
