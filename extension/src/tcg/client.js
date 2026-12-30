/**
 * The only place that talks to TCGplayer. Requests go out one after the other at a slow pace, and
 * everything stops when TCGplayer refuses one. Nothing here runs on its own: every call comes from
 * a click in the panel.
 */

/** TCGplayer said no (403) or "slow down" (429). Status 0: it may have, but nobody can tell, see #send(). */
export class Refused extends Error {
  constructor(status, retryAt, options) {
    super(status ? `TCGplayer refused a request (${status}).` : 'TCGplayer gave no answer and may have refused a request.', options);
    this.name = 'Refused';
    this.status = status;
    this.retryAt = retryAt;
  }
}

/** Any other failed request. `body` is the parsed answer if there was one. */
export class Failed extends Error {
  constructor(status, body) {
    super(status ? `TCGplayer answered with an error (${status}).` : 'TCGplayer could not be reached.');
    this.name = 'Failed';
    this.status = status;
    this.body = body;
  }
}

const PAUSE_AFTER_REFUSAL = 60_000;
/** About one request in 2,000 fails on TCGplayer's side. A moment later the same one works. */
const PAUSE_AFTER_FAILURE = 2_000;
/** A second failure within this time is more than a hiccup. */
const TROUBLE = 10_000;

/**
 * Aborts after `ms` in which the page was awake. Browsers can freeze a hidden page together with its
 * requests, and those go on when it wakes up. Counting steps leaves such a pause out.
 */
function timeLimit(ms, steps = 30) {
  const control = new AbortController();
  const timer = setInterval(() => --steps || control.abort(), ms / steps);
  return { signal: control.signal, clear: () => clearInterval(timer) };
}

export class Client {
  #cache = new Map();
  #queue = Promise.resolve();
  #last = -Infinity;
  /** @type {Refused | null} the last one */
  #refusal = null;
  #failedAt = -Infinity;

  /**
   * @param {{ fetch?: typeof fetch, gapMs?: number, cacheMs?: number, limitMs?: number, now?: () => number,
   *   wait?: (ms: number) => Promise<void> }} [options] everything but `gapMs` is for tests
   *   `limitMs`: how long to wait for an answer. A connection can die without anybody noticing.
   */
  constructor({
    fetch = (...args) => globalThis.fetch(...args),
    gapMs = 250,
    cacheMs = 10 * 60_000,
    limitMs = 30_000,
    now = () => Date.now(),
    wait = (ms) => new Promise((done) => setTimeout(done, ms)),
  } = {}) {
    Object.assign(this, { fetch, gapMs, cacheMs, limitMs, now, wait });
    /** Requests sent so far. */
    this.sent = 0;
  }

  get(url, options) {
    return this.request('GET', url, undefined, options);
  }

  /** `cache: true` reuses an identical answer from the last ten minutes, and asks again if there is none. For reads only. */
  post(url, body, options) {
    return this.request('POST', url, body, options);
  }

  request(method, url, body, { signal, cache = false } = {}) {
    const key = cache ? `${method} ${url} ${JSON.stringify(body)}` : null;
    const hit = key && this.#cache.get(key);
    if (hit && this.now() - hit.at < this.cacheMs) return Promise.resolve(hit.data);
    const send = () => this.#send(method, url, body, signal);
    const run = this.#queue.then(() => (key ? this.insist(send) : send()));
    this.#queue = run.catch(() => {});
    return key
      ? run.then((data) => {
          const at = this.now();
          for (const [old, answer] of this.#cache) if (at - answer.at >= this.cacheMs) this.#cache.delete(old);
          this.#cache.set(key, { at, data });
          return data;
        })
      : run;
  }

  /**
   * Runs a task, and once more after a pause if a server of TCGplayer failed or an answer took too long.
   * The task must do no harm the second time. A refusal is final.
   * @template T
   * @param {() => Promise<T>} task
   * @returns {Promise<T>}
   */
  async insist(task) {
    try {
      return await task();
    } catch (error) {
      if (!(error instanceof Failed && [0, 500, 502, 504].includes(error.status))) throw error;
      const trouble = this.now() - this.#failedAt < TROUBLE;
      this.#failedAt = this.now();
      if (trouble) throw error;
      await this.wait(PAUSE_AFTER_FAILURE);
      return task();
    }
  }

  /** Nothing is sent any more until the pause is over. */
  #refuse(status, { seconds = 0, cause } = {}) {
    this.#refusal = new Refused(status, this.now() + Math.max(PAUSE_AFTER_REFUSAL, seconds * 1000), { cause });
    return this.#refusal;
  }

  async #send(method, url, body, signal) {
    signal?.throwIfAborted();
    if (this.#refusal && this.now() < this.#refusal.retryAt) throw this.#refusal;
    const gap = this.#last + this.gapMs - this.now();
    if (gap > 0) await this.wait(gap);
    signal?.throwIfAborted();
    this.#last = this.now();
    this.sent++;
    const late = timeLimit(this.limitMs);
    let response;
    let text;
    try {
      response = await this.fetch(url, {
        method,
        credentials: 'include',
        headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, late.signal]) : late.signal,
      });
      text = await response.text();
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      // TCGplayer's firewall refuses without the headers that let a script read the answer. To us
      // that looks like a connection that broke off, so such a failure counts as a refusal.
      if (!late.signal.aborted && globalThis.navigator?.onLine !== false) throw this.#refuse(0, { cause: error });
      throw new Failed(0, String(error));
    } finally {
      late.clear();
    }
    if (response.status === 403 || response.status === 429) {
      throw this.#refuse(response.status, { seconds: Number(response.headers?.get?.('Retry-After')) || 0 });
    }
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // Not JSON: fine for empty answers, an error otherwise.
      if (response.ok) throw new Failed(response.status, text.slice(0, 200));
    }
    if (!response.ok) throw new Failed(response.status, data);
    return data;
  }
}
