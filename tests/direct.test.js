import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from './fuzz.js';
import { check } from './tiny.js';

const failed = (seed) => (error) => assert.fail(`seed ${seed}: ${error.message}`);

test('finds the cheapest plan by the Direct rule in 300 tiny shops', async () => {
  for (let seed = 1; seed <= 300; seed++) assert.notEqual(await check(seed).catch(failed(seed)), 'open', `seed ${seed} without proof`);
});

test('60 random shops: no card gets lost, totals are right, undo leads back', async () => {
  for (let seed = 1; seed <= 60; seed++) await run(seed, { timeMs: 100 }).catch(failed(seed));
});
