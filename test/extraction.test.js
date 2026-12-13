import test from 'node:test';
import assert from 'node:assert/strict';
import { splitCis, splitIso27001 } from '../src/external_controls/control_extraction/llama_chat.js';

test('CIS tree text is split into distinct control sections', () => {
  const sections = splitCis('CONTROL 1\nFirst control\nCONTROL 1\nContinuation\nCONTROL 2\nSecond control');
  assert.deepEqual([...sections.keys()], ['1', '2']);
  assert.equal(sections.get('1'), 'CONTROL 1\nFirst control\nCONTROL 1\nContinuation');
  assert.equal(sections.get('2'), 'CONTROL 2\nSecond control');
});

test('ISO document text is split on top-level clauses', () => {
  const sections = splitIso27001('Preface\n5 – Organizational controls\nDetails\n6 – People controls\nMore');
  assert.deepEqual([...sections.keys()], ['5', '6']);
  assert.equal(sections.get('5'), '5 – Organizational controls\nDetails');
});
