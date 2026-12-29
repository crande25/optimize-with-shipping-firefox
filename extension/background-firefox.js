/**
 * Runs the exact solver for the panel, in Firefox. All extensions share one thread there, and the
 * browser waits for some of them before it loads anything: with the solver on that thread, a content
 * blocker would hold up every tab for seconds. So each job gets a worker with a thread of its own.
 *
 * Firefox ends this script 30 seconds after the last message, even if a job is still running. None
 * takes that long, see LONGEST in src/highs.js.
 */
chrome.runtime.onMessage.addListener((job, sender, answer) => {
  const worker = new Worker('solver-worker.js', { type: 'module' });
  const finish = (result) => {
    worker.terminate();
    answer(result);
  };
  worker.onmessage = ({ data }) => finish(data);
  worker.onerror = ({ message }) => finish({ error: message || 'The worker did not start.' });
  worker.postMessage(job);
  return true; // the answer comes later
});
