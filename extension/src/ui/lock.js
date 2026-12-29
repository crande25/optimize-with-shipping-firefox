/** Only one tab at a time may change the cart. The browser frees the lock when that tab closes or crashes. */

const NAME = 'optimize-with-shipping';

export const isLocked = async () => (await navigator.locks.query()).held.some(({ name }) => name === NAME);

/**
 * Runs `task` and holds the lock until it is done.
 * @template T
 * @param {(lock: Lock | null) => Promise<T>} task gets null if another tab has the lock
 * @returns {Promise<T>}
 */
export async function withLock(task) {
  const options = { ifAvailable: true };
  if (typeof exportFunction === 'undefined') return navigator.locks.request(NAME, options, task);
  // In Firefox the lock belongs to the page, which may neither call functions of an extension nor
  // wait for its promises. exportFunction() and window.Promise make some that belong to the page.
  let result;
  const start = (lock) => {
    result = task(lock);
    return new window.Promise(exportFunction((done) => void result.then(() => done(), () => done()), window));
  };
  await navigator.locks.request(NAME, options, exportFunction(start, window));
  return result;
}
