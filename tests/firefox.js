/** Firefox for launch() in browser.js, driven through WebDriver BiDi. */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { poll, wait } from './wait.js';

/** `proxy`: everything but localhost has to go through it. */
const preferences = (proxy) => ({
  'network.proxy.type': 1,
  'network.proxy.http': proxy.hostname,
  'network.proxy.http_port': Number(proxy.port),
  'network.proxy.ssl': proxy.hostname,
  'network.proxy.ssl_port': Number(proxy.port),
  'network.proxy.failover_direct': false,
  'app.update.enabled': false,
  'browser.shell.checkDefaultBrowser': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.enabled': false,
  // Firefox only mentions mistakes in a manifest in a log. This way it refuses the extension.
  'extensions.webextensions.warnings-as-errors': true,
  'ui.prefersReducedMotion': 1,
});

/** Nobody listens at this address. */
const NOWHERE = '127.0.0.1:9';

export async function launchFirefox(path, { extension, proxy = NOWHERE } = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'tcg-panel-'));
  const lines = Object.entries(preferences(new URL(`http://${proxy}`))).map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`);
  await writeFile(join(profile, 'user.js'), lines.join('\n'));
  const child = spawn(path, ['--headless', '--no-remote', '--wait-for-browser', '--profile', profile, '--remote-debugging-port', '0', '--remote-allow-system-access'], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' }, // for inBrowser()
  });
  const gone = new Promise((done) => {
    child.once('close', done);
    child.once('error', done);
  });
  let log = '';
  const address = await new Promise((found, failed) => {
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      log += chunk;
      const [, url] = /BiDi listening on (ws:\S+)\s/.exec(log) ?? [];
      if (url) found(url);
    });
    gone.then((why) => failed(new Error(`${path} ended: ${why?.message ?? log.slice(-300)}`)));
  });
  const socket = new WebSocket(`${address}/session`);
  await new Promise((done, failed) => {
    socket.onopen = done;
    socket.onerror = () => failed(new Error(`${path} takes no commands`));
  });

  const open = new Map();
  /** What each page has logged. */
  const logs = new Map();
  let id = 0;
  socket.onclose = () => {
    for (const { failed } of open.values()) failed(new Error(`${path} ended: ${log.slice(-300)}`));
  };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.type === 'event') {
      const { level, text, source } = message.params;
      if (['error', 'warn'].includes(level)) logs.get(source.context)?.push(text);
      return;
    }
    const { done, failed } = open.get(message.id);
    open.delete(message.id);
    if (message.type === 'error') failed(new Error(`${message.error}: ${message.message}`));
    else done(message.result);
  };
  const send = (method, params = {}) =>
    new Promise((done, failed) => {
      open.set(++id, { done, failed });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (context, body) => {
    const { result, exceptionDetails } = await send('script.evaluate', {
      expression: `(async () => JSON.stringify((await (async () => { ${body} })()) ?? null))()`,
      target: { context },
      awaitPromise: true,
      userActivation: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.text);
    return JSON.parse(result.value);
  };
  await send('session.new', { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
  await send('session.subscribe', { events: ['log.entryAdded'] });

  let installed;
  const install = async (file) => {
    ({ extension: installed } = await send('webExtension.install', { extensionData: { type: file.endsWith('.zip') ? 'archivePath' : 'path', path: file } }));
  };
  const close = async () => {
    send('browser.close').catch(() => {});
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
  /** Runs code in the window of the browser itself, which knows its extensions. */
  const inBrowser = async (body) => {
    const { contexts } = await send('browsingContext.getTree', { 'moz:scope': 'chrome' });
    return evaluate(contexts[0].context, `const { extension } = WebExtensionPolicy.getByID('${installed}'); ${body}`);
  };

  return {
    install,
    async worker() {
      return (await inBrowser('return extension.backgroundState')) === 'running' ? { end: () => inBrowser('await extension.terminateBackground()') } : undefined;
    },
    async open(url, { width = 1280, height = 800, beside } = {}) {
      const userContext = extension ? 'default' : (beside?.context ?? (await send('browser.createUserContext')).userContext);
      const { context } = await send('browsingContext.create', { type: 'window', userContext });
      const errors = [];
      logs.set(context, errors);
      const page = {
        errors,
        context: userContext,
        resize: (w, h = height) => send('browsingContext.setViewport', { context, viewport: { width: w, height: h } }),
        run: (body) => evaluate(context, body),
        until: (condition, what = condition, ms = undefined) => poll(() => page.run(`return ${condition}`), what, ms),
      };
      await page.resize(width);
      await send('browsingContext.navigate', { context, url, wait: 'interactive' });
      return page;
    },
    close,
  };
}
