/**
 * Packs the extension into dist/: for Mozilla, for the Chrome Web Store, and as the folder dist/chrome,
 * which Chrome and Edge can load as it is.
 * Usage: node tools/package.js
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const extension = fileURLToPath(new URL('../extension', import.meta.url));

/** January 1, 2026, for every file: the same files always give the same package. */
const DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/** @param {{ name: string, data: Buffer }[]} files */
function zip(files) {
  const parts = [];
  const list = [];
  let offset = 0;
  for (const { name, data } of files) {
    const packed = deflateRawSync(data, { level: 9 });
    // Version 2.0, names in UTF-8, deflated. The list at the end repeats this part of every header.
    const facts = Buffer.alloc(26);
    [20, 0x0800, 8, 0, DATE].forEach((value, i) => facts.writeUInt16LE(value, 2 * i));
    [crc32(data), packed.length, data.length].forEach((value, i) => facts.writeUInt32LE(value, 10 + 4 * i));
    facts.writeUInt16LE(Buffer.byteLength(name), 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(offset, 10);
    const file = [Buffer.from('PK\x03\x04'), facts, Buffer.from(name), packed];
    parts.push(...file);
    list.push(Buffer.from('PK\x01\x02\x14\x00'), facts, place, Buffer.from(name));
    offset += file.reduce((n, part) => n + part.length, 0);
  }
  const end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(list.reduce((n, part) => n + part.length, 0), 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, ...list, Buffer.from('PK\x05\x06'), end]);
}

/** What only Firefox uses. */
const FIREFOX_ONLY = ['background-firefox.js', 'solver-worker.js'];

/** The same extension without the parts for Firefox. */
function forChrome(files) {
  return files.filter(({ name }) => !FIREFOX_ONLY.includes(name)).map((file) => {
    if (file.name !== 'manifest.json') return file;
    const { browser_specific_settings, background: { scripts, ...background }, ...manifest } = JSON.parse(file.data);
    return { name: file.name, data: Buffer.from(`${JSON.stringify({ ...manifest, background }, null, 2)}\n`) };
  });
}

/**
 * Writes the packages to a folder.
 * @returns {Promise<{ firefox: string, chrome: string, unpacked: string }>} their paths. `unpacked`: a
 *   folder with the content of the package for Chrome
 */
export async function pack(folder) {
  const { version } = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
  const entries = await readdir(extension, { recursive: true, withFileTypes: true });
  const names = entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(extension.length + 1).replaceAll('\\', '/'));
  const files = await Promise.all(names.sort().map(async (name) => ({ name, data: await readFile(join(extension, name)) })));
  const chromeFiles = forChrome(files);
  const paths = {
    firefox: join(folder, `optimize-with-shipping-${version}.zip`),
    chrome: join(folder, `optimize-with-shipping-chrome-${version}.zip`),
    unpacked: join(folder, 'chrome'),
  };
  await mkdir(folder, { recursive: true });
  await writeFile(paths.firefox, zip(files));
  await writeFile(paths.chrome, zip(chromeFiles));
  await rm(paths.unpacked, { recursive: true, force: true }); // no file of an earlier version may stay
  for (const { name, data } of chromeFiles) {
    await mkdir(dirname(join(paths.unpacked, name)), { recursive: true });
    await writeFile(join(paths.unpacked, name), data);
  }
  return paths;
}

if (import.meta.main) console.log(Object.values(await pack(fileURLToPath(new URL('../dist', import.meta.url)))).join('\n'));
