import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReference, scores, summarize } from '../scripts/benchmark.js';

test('benchmark references accept comma, semicolon, and newline separators', () => {
  assert.deepEqual(parseReference('1.1; 2.2\n3.3,1.1'), new Set(['1.1', '2.2', '3.3']));
});

test('benchmark scores and aggregate metrics match exact and recall thresholds', () => {
  const row = scores(new Set(['1.1', '2.2']), new Set(['1.1', '2.2', '3.3']));
  assert.deepEqual(row, {
    tp: 2,
    fp: 1,
    fn: 0,
    precision: 2 / 3,
    recall: 1,
    f1: 0.8,
    exact: false,
    acceptable: true,
  });
  assert.deepEqual(summarize([row]), {
    micro_precision: 2 / 3,
    micro_recall: 1,
    micro_f1: 0.8,
    macro_precision: 2 / 3,
    macro_recall: 1,
    macro_f1: 0.8,
    exact_match: 0,
    acceptable_coverage: 1,
  });
});
