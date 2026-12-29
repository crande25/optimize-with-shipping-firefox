/**
 * Fills dist/chrome-repo, a clone of the repository for Chrome, from this one: the extension without the
 * parts for Firefox, the install page, and a README that shares sections with the one here.
 * Usage: node tools/chrome-repo.js, then commit and push in dist/chrome-repo
 */
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pack } from './package.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const repo = join(root, 'dist', 'chrome-repo');

const main = await readFile(join(root, 'README.md'), 'utf8');
/** A section of the README here, without the parts below its last line. */
function section(title) {
  const found = main.split(/^(?=## )/m).find((part) => part.startsWith(`## ${title}\n`));
  if (!found) throw new Error(`README.md has no section "${title}"`);
  return found.trimEnd();
}

const { unpacked } = await pack(join(root, 'dist'));
await mkdir(repo, { recursive: true });
// Everything is written anew, except for what git keeps there.
for (const name of await readdir(repo)) if (name !== '.git') await rm(join(repo, name), { recursive: true });
await cp(unpacked, join(repo, 'extension'), { recursive: true });
await cp(join(root, 'docs'), join(repo, 'docs'), { recursive: true });
await cp(join(root, 'chrome', 'index.html'), join(repo, 'docs', 'index.html'));
for (const name of ['LICENSE', '.gitattributes']) await cp(join(root, name), join(repo, name));
const readme = await readFile(join(root, 'chrome', 'README.md'), 'utf8');
await writeFile(join(repo, 'README.md'), readme.replace(/<!-- section: (.+) -->/g, (_, title) => section(title)));
console.log(repo);
