/** Waiting for things that take a moment, for the tests in browsers. */

export const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Looks again and again until there is something to see. An error counts as nothing. */
export async function poll(look, what, ms = 20_000) {
  for (const end = Date.now() + ms; ; await wait(40)) {
    const seen = await look().catch(() => null);
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`Waited in vain for ${what}`);
  }
}
