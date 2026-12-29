/** The extension's background worker for the preview, with the one thing it needs of the browser. */
const listener = new Promise((found) => {
  globalThis.chrome = { runtime: { onMessage: { addListener: found } } };
});
onmessage = async ({ data: { id, job } }) => (await listener)(JSON.parse(job), {}, (answer) => postMessage({ id, answer: JSON.stringify(answer) }));
import('../extension/background.js');
