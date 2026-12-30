/**
 * Takes the place of TCGplayer for the installed extension: a proxy that answers all requests for
 * tcgplayer.com with the made-up shop. Nothing else gets through, so nothing leaves this computer.
 */
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';

export const SITE = 'https://www.tcgplayer.com';

/** Like the real page: it asks for the cart it shows, and has a button of its own. */
const PAGE = `<!DOCTYPE html><title>Cart</title><div class="optimize-btn-block"><button data-testid="btnOptimize">Optimize</button></div>
  <script>fetch('https://mpgateway.tcgplayer.com/v1/cart/abc123/summary?countryCode=US')</script>`;

/** Made for these tests and trusted by nobody: the browsers are told to accept any certificate. */
const KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgLvzEGRSNtwQZTlhM
RevKIMUk3M2l9UMoomzaI/7ivaShRANCAASH7oZmg9iD/TT+tlbZ80gm79Eh22MB
Zkw+WHZc8vHfVi9Gb6wv4ZfL7kVC6uvj3jKz895hlMABVBA0r0h+QFMf
-----END PRIVATE KEY-----`;
const CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIBojCCAUegAwIBAgIUPQmWspUILDnTmGaXCUewC+H8qY0wCgYIKoZIzj0EAwIw
FzEVMBMGA1UEAwwMbWFkZS11cCBzaG9wMCAXDTI2MTIyOTAxNTgyOVoYDzIxMjYx
MjA1MDE1ODI5WjAXMRUwEwYDVQQDDAxtYWRlLXVwIHNob3AwWTATBgcqhkjOPQIB
BggqhkjOPQMBBwNCAASH7oZmg9iD/TT+tlbZ80gm79Eh22MBZkw+WHZc8vHfVi9G
b6wv4ZfL7kVC6uvj3jKz895hlMABVBA0r0h+QFMfo28wbTAdBgNVHQ4EFgQUMR0n
dF56zwmq12CJrtamTcScQVswHwYDVR0jBBgwFoAUMR0ndF56zwmq12CJrtamTcSc
QVswDwYDVR0TAQH/BAUwAwEB/zAaBgNVHREEEzARgg8qLnRjZ3BsYXllci5jb20w
CgYIKoZIzj0EAwIDSQAwRgIhAIpD/G8Hn4uTFB9swjOLnjzZUYJMB6m/vmiEBMxS
VxUpAiEArZ1GXJpvp0GRZypm4HVVvPofc0I+yeaJO9Tl38bwLK8=
-----END CERTIFICATE-----`;

/** @param {import('./fake-tcg.js').FakeTCG} shop */
export async function replaceSite(shop) {
  /** Requests wait for this before they are answered. */
  let gate = null;
  /** Requests that were refused, once the site does that. @type {string[] | null} */
  let refused = null;
  const answer = async ({ method, url, headers }, body) => {
    const address = `https://${headers.host}${url}`;
    if (address.startsWith(SITE)) return { status: 200, type: 'text/html', text: PAGE };
    if (method === 'OPTIONS' || address.includes('/summary?')) return { status: 200, type: 'application/json', text: '{}' };
    await gate;
    const response = await shop.fetch(address, { method, body: body || undefined });
    return { status: response.status, type: 'application/json', text: await response.text() };
  };
  const site = createSecureServer({ key: KEY, cert: CERTIFICATE }, async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    if (refused && `https://${request.headers.host}` !== SITE) {
      refused.push(`${request.method} ${request.url}`);
      return void response.writeHead(403).end();
    }
    const { status, type, text } = await answer(request, body);
    response.writeHead(status, {
      'Content-Type': type,
      'Access-Control-Allow-Origin': SITE,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE',
    });
    response.end(text);
  });
  const sockets = new Set();
  const proxy = createServer((_, response) => response.writeHead(502).end());
  proxy.on('connect', ({ url }, socket) => {
    sockets.add(socket.on('error', () => {}));
    if (!/^[\w-]+\.tcgplayer\.com:443$/.test(url)) return void socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    socket.write('HTTP/1.1 200 OK\r\n\r\n');
    site.emit('connection', socket);
  });
  await new Promise((ready) => proxy.listen(0, '127.0.0.1', ready));
  return {
    /** For the options of launch(). */
    proxy: `127.0.0.1:${proxy.address().port}`,
    /** Leaves all requests unanswered until the returned function is called. */
    hold() {
      let go;
      gate = new Promise((done) => (go = done));
      return go;
    },
    /**
     * From now on everything but the page is refused the way TCGplayer's firewall does it: without the
     * headers that let a script read the answer.
     * @returns {string[]} a list that grows with every refused request
     */
    refuse: () => (refused = []),
    /** From now on the site can't be reached. */
    close() {
      proxy.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
