/**
 * Opens pages in an installed browser, without a window, with a profile of its own, and without a
 * way to any other computer. Chrome and Edge are driven through their DevTools protocol, Firefox
 * needs another one: see firefox.js.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { launchFirefox } from './firefox.js';
import { poll, wait } from './wait.js';

const { ProgramFiles, 'ProgramFiles(x86)': ProgramFiles86, LOCALAPPDATA } = process.env;
const PLACES = {
  win32: [ProgramFiles, ProgramFiles86, LOCALAPPDATA].flatMap((dir) => ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe', 'Mozilla Firefox\\firefox.exe'].map((file) => join(dir ?? '', file))),
  darwin: ['Google Chrome', 'Microsoft Edge', 'Chromium', 'Firefox'].map((name) => `/Applications/${name}.app/Contents/MacOS/${name === 'Firefox' ? 'firefox' : name}`),
  linux: ['google-chrome', 'microsoft-edge', 'chromium', 'chromium-browser', 'firefox'].map((name) => `/usr/bin/${name}`),
};

/** The BROWSER variable, or all browsers found in the usual places. */
export const browserPaths = () => (process.env.BROWSER ? [process.env.BROWSER] : [...new Set(PLACES[process.platform])].filter(existsSync));

export const isFirefox = (path) => /firefox/i.test(basename(path));

/**
 * @param {{ extension?: string, proxy?: string }} [options] `extension`: folder of an extension to
 *   load, or its package for Firefox. `proxy`: address of what takes the place of the internet
 */
export async function launch(path, { extension, proxy } = {}) {
  if (isFirefox(path)) return launchFirefox(path, { extension, proxy });
  const profile = await mkdtemp(join(tmpdir(), 'tcg-panel-'));
  const child = spawn(path, [
    '--headless=new',
    '--remote-debugging-pipe',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    extension ? '--enable-unsafe-extension-debugging' : '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    ...(proxy ? [`--proxy-server=${proxy}`, '--ignore-certificate-errors'] : []),
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const [, , log, input, output] = child.stdio;
  const open = new Map();
  const sessions = new Map();
  let id = 0;
  let text = '';
  log.on('data', (chunk) => (text += chunk));
  input.on('error', () => {}); // it has ended
  const gone = new Promise((done) => {
    child.once('close', done);
    child.once('error', done);
  });
  gone.then((why) => {
    for (const { failed } of open.values()) failed(new Error(`${path} ended: ${why?.message ?? text.slice(-300)}`));
  });
  const receive = (message) => {
    if (!message.id) return void sessions.get(message.sessionId)?.[message.method]?.(message.params);
    const { done, failed } = open.get(message.id);
    open.delete(message.id);
    if (message.error) failed(new Error(message.error.message));
    else done(message.result);
  };
  let rest = '';
  output.setEncoding('utf8').on('data', (chunk) => {
    const messages = (rest + chunk).split('\0');
    rest = messages.pop();
    for (const message of messages) receive(JSON.parse(message));
  });
  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((done, failed) => {
      open.set(++id, { done, failed });
      input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  /** A page to talk to. `on` holds what to do with its events, by name. */
  const attach = async (targetId) => {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const on = {};
    sessions.set(sessionId, on);
    return { on, send: (method, params) => send(method, params, sessionId) };
  };
  let installed;
  /** The same again is an update. */
  const install = async (folder) => {
    ({ id: installed } = await send('Extensions.loadUnpacked', { path: folder }));
  };
  const close = async () => {
    send('Browser.close').catch(() => {});
    await Promise.race([gone, wait(5000)]);
    child.kill();
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  if (extension) {
    await install(extension).catch(async (error) => {
      await close(); // or the test would never end
      throw error;
    });
  }

  return {
    install,
    /** The background script of the extension while it runs. */
    async worker() {
      const { targetInfos } = await send('Target.getTargets', { filter: [{ type: 'service_worker' }] });
      const target = targetInfos.find((x) => x.url.startsWith(`chrome-extension://${installed}/`));
      return target && { end: () => send('Target.closeTarget', { targetId: target.targetId }) };
    },
    /**
     * A page on its own, as in a profile that only it uses, or a second tab `beside` another page.
     * `errors` collects what the page logs as an error or a warning or doesn't catch. With an
     * extension all pages share one profile, the only one it runs in.
     */
    async open(url, { width = 1280, height = 800, beside } = {}) {
      const browserContextId = extension ? undefined : (beside?.context ?? (await send('Target.createBrowserContext')).browserContextId);
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
      const errors = [];
      const page = {
        ...(await attach(targetId)),
        errors,
        context: browserContextId,
        resize: (w, h = height) => page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }),
        /** Runs the body of an async function in the page. */
        async run(body) {
          const { result, exceptionDetails: e } = await page.send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
          if (e) throw new Error(e.exception?.description ?? e.text);
          return result.value;
        },
        until: (condition, what = condition, ms = undefined) => poll(() => page.run(`return ${condition}`), what, ms),
      };
      page.on['Runtime.exceptionThrown'] = ({ exceptionDetails: e }) => errors.push(e.exception?.description ?? e.text);
      page.on['Runtime.consoleAPICalled'] = ({ type, args }) => {
        if (['error', 'warning'].includes(type)) errors.push(args.map((a) => a.value ?? a.description).join(' '));
      };
      await page.send('Runtime.enable');
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await page.resize(width);
      await page.send('Page.navigate', { url });
      return page;
    },
    close,
  };
}
