import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { extractJsonPayload, filterMappings, parseRawMappings, runMapping } from '../src/mapping/engine/mapping_loop.js';
import { JudgeLoop } from '../src/judge/judge_loop.js';
import { parseArgs } from '../src/pipeline.js';

test('mapping output parser accepts JSON arrays wrapped in prose and fences', () => {
  const mappings = [{ safeguard_id: '1.1', mapping: 'FULL', reason: 'Direct coverage' }];
  assert.deepEqual(extractJsonPayload(`Result:\n\`\`\`json\n${JSON.stringify(mappings)}\n\`\`\``), mappings);
  assert.deepEqual(parseRawMappings({ content: JSON.stringify({ mappings }) }), mappings);
});

test('mapping parser rejects invalid payloads and filtering preserves only supported matches', () => {
  assert.throws(() => extractJsonPayload('No structured response'), /Unable to extract JSON mappings/);
  assert.deepEqual(
    filterMappings([
      { safeguard_id: '1.1', mapping: 'FULL' },
      { safeguard_id: '1.2', mapping: 'NONE' },
      { mapping: 'PARTIAL' },
    ], 'CIS v8'),
    [{ safeguard_id: '1.1', framework: 'CIS v8', mapping: 'FULL', reason: '' }],
  );
});

test('pipeline flags retain defaults and reject invalid control limits', () => {
  assert.equal(parseArgs([]).maxControls, 317);
  assert.equal(parseArgs(['--max-controls', '50']).maxControls, 50);
  assert.throws(() => parseArgs(['--max-controls', '50items']), /must be an integer/);
});

test('mapping stage writes the established per-control result shape', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ccf-mapping-'));
  try {
    await runMapping(
      [{ 'CCF ID': 'CCF-1', 'Control Name': 'Example', 'Control Domain': 'Asset', 'Control Description': 'Keep inventory' }],
      [{ framework: 'CIS', safeguard_id: '1.1', safeguard_title: 'Inventory', safeguard_description: 'Maintain records' }],
      tempDir,
      { invoke: async () => ({ content: '[{"safeguard_id":"1.1","mapping":"FULL","reason":"Direct coverage"}]' }) },
    );
    const result = JSON.parse(await readFile(path.join(tempDir, 'CCF-1.json'), 'utf8'));
    assert.equal(result.internal_control_id, 'CCF-1');
    assert.equal(result.internal_control_name, 'Example');
    assert.match(result.processed_at, /\+00:00$/);
    assert.equal(result.total_mapped, 1);
    assert.deepEqual(result.mappings, [{
      safeguard_id: '1.1',
      framework: 'CIS',
      mapping: 'FULL',
      reason: 'Direct coverage',
    }]);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('judge stage sends indexed source data and persists the judge result', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ccf-judge-'));
  const mappingDir = path.join(tempDir, 'mappings');
  const judgeDir = path.join(tempDir, 'judges');
  try {
    await mkdir(mappingDir);
    await writeFile(path.join(mappingDir, 'CCF-1.json'), JSON.stringify({
      internal_control_id: 'CCF-1',
      mappings: [{ safeguard_id: '1.1', mapping: 'FULL', reason: 'Direct coverage' }],
    }));
    const judge = new JudgeLoop({
      mappingResultsDir: mappingDir,
      judgeOutputDir: judgeDir,
      internalControls: [{ 'CCF ID': 'CCF-1', 'Control Name': 'Example' }],
      externalCatalog: [{ safeguard_id: '1.1', safeguard_title: 'Inventory', safeguard_description: 'Maintain records' }],
      llmClient: { invoke: async (messages) => {
        const payload = JSON.parse(messages[1].content);
        assert.equal(payload.mapped_results[0].external_title, 'Inventory');
        return { content: JSON.stringify({ overall_verdict: 'APPROVED', per_mapping_verdicts: [], false_negatives: [] }) };
      } },
      systemRulesSummary: 'Rules',
    });
    assert.deepEqual(await judge.run(), {
      total: 1,
      approved: 1,
      approved_with_warnings: 0,
      quarantined: 0,
    });
    const result = JSON.parse(await readFile(path.join(judgeDir, 'CCF-1_judge.json'), 'utf8'));
    assert.equal(result.internal_control_id, 'CCF-1');
    assert.equal(result.overall_verdict, 'APPROVED');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
