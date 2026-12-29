/** Runs one job of the exact solver, for background-firefox.js. */
import { solve } from './src/highs.js';

onmessage = async ({ data: job }) => postMessage(await solve(job).catch((error) => ({ error: String(error) })));
