/** Serves this folder on localhost for tests/preview.html and the pages in docs. Usage: node tools/serve.js [port] */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.png': 'image/png', '.json': 'application/json' };

/** @returns {Promise<{ address: string, close: () => void }>} `port` 0 picks a free one */
export async function serve(port = 0) {
  const server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
    const file = join(root, path);
    if (!file.startsWith(root)) return void response.writeHead(403).end();
    try {
      const data = await readFile(file);
      response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(data);
    } catch {
      response.writeHead(404).end('Not found');
    }
  });
  await new Promise((ready) => server.listen(port, '127.0.0.1', ready));
  return { address: `http://localhost:${server.address().port}`, close: () => server.close() };
}

if (import.meta.main) console.log(`${(await serve(Number(process.argv[2] || 5178))).address}/tests/preview.html`);
