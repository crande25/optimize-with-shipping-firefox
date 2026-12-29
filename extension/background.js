/**
 * Runs the exact solver for the panel. In the page it would freeze everything for seconds.
 * This is the script for Chrome and Edge, where it has a thread to itself. Firefox: background-firefox.js.
 */
import { solve } from './src/highs.js';

chrome.runtime.onMessage.addListener((job, sender, answer) => {
  solve(job).then(answer, (error) => answer({ error: String(error) }));
  return true; // the answer comes later
});
