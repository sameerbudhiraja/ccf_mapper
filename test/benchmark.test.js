import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const EXPECTED_CSV = 'output/expected_output/CIS_expected_mapping.csv';
export const MAPPING_DIR = 'output/mapping_results';
export const JUDGE_DIR = 'output/judge_results';
export const OUTPUT_CSV = 'output/benchmark_results.csv';
export const ACCEPTABLE_RECALL = 0.8;

export function parseReference(value) {
  if (!value) return new Set();
  return new Set(value.replaceAll('\n', ',').replaceAll(';', ',').split(',').map((item) => item.trim()).filter(Boolean));
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      row.push(field);
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
      if (character === '\r' && text[index + 1] === '\n') index += 1;
    } else {
      field += character;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.some((cell) => cell !== '')) rows.push(row);
  }
  if (quoted) throw new Error('Invalid CSV: unterminated quoted field');
  if (!rows.length) return [];
  const headers = rows[0];
  return rows.slice(1).map((cells) =>
    Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ''])));
}

export async function loadExpected(filepath = EXPECTED_CSV) {
  const rows = parseCsv(await readFile(filepath, 'utf8'));
  return new Map(rows.map((row) => [row['CCF ID'].trim(), parseReference(row['CIS ref'])]));
}

export async function loadRawPrediction(controlId, mappingDir = MAPPING_DIR) {
  const filepath = path.join(mappingDir, `${controlId}.json`);
  let data;
  try {
    data = JSON.parse(await readFile(filepath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return new Set();
    throw error;
  }
  return new Set((data.mappings ?? []).map((mapping) => mapping.safeguard_id).filter(Boolean));
}

export async function loadJudgePrediction(controlId, mappingDir = MAPPING_DIR, judgeDir = JUDGE_DIR) {
  const predicted = await loadRawPrediction(controlId, mappingDir);
  const judgePath = path.join(judgeDir, `${controlId}_judge.json`);
  let judge;
  try {
    judge = JSON.parse(await readFile(judgePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return predicted;
    throw error;
  }
  for (const verdict of judge.per_mapping_verdicts ?? []) {
    if (verdict.external_id && verdict.verdict === 'REJECT') predicted.delete(verdict.external_id);
  }
  for (const falseNegative of judge.false_negatives ?? []) {
    if (falseNegative.external_id) predicted.add(falseNegative.external_id);
  }
  return predicted;
}

export function scores(expected, predicted) {
  let truePositive = 0;
  for (const item of expected) if (predicted.has(item)) truePositive += 1;
  const falsePositive = predicted.size - truePositive;
  const falseNegative = expected.size - truePositive;
  const precision = truePositive + falsePositive ? truePositive / (truePositive + falsePositive) : 1;
  const recall = truePositive + falseNegative ? truePositive / (truePositive + falseNegative) : 1;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    tp: truePositive,
    fp: falsePositive,
    fn: falseNegative,
    precision,
    recall,
    f1,
    exact: expected.size === predicted.size && [...expected].every((item) => predicted.has(item)),
    acceptable: recall >= ACCEPTABLE_RECALL,
  };
}

export function summarize(rows) {
  const tp = rows.reduce((total, row) => total + row.tp, 0);
  const fp = rows.reduce((total, row) => total + row.fp, 0);
  const fn = rows.reduce((total, row) => total + row.fn, 0);
  const precision = tp + fp ? tp / (tp + fp) : 1;
  const recall = tp + fn ? tp / (tp + fn) : 1;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    micro_precision: precision,
    micro_recall: recall,
    micro_f1: f1,
    macro_precision: rows.reduce((sum, row) => sum + row.precision, 0) / rows.length,
    macro_recall: rows.reduce((sum, row) => sum + row.recall, 0) / rows.length,
    macro_f1: rows.reduce((sum, row) => sum + row.f1, 0) / rows.length,
    exact_match: rows.filter((row) => row.exact).length / rows.length,
    acceptable_coverage: rows.filter((row) => row.acceptable).length / rows.length,
  };
}

function csvCell(value, field) {
  const rendered = typeof value === 'boolean'
    ? (value ? 'True' : 'False')
    : (typeof value === 'number' && Number.isInteger(value) && !['tp', 'fp', 'fn'].includes(field) ? `${value}.0` : String(value));
  return /[",\r\n]/.test(rendered) ? `"${rendered.replaceAll('"', '""')}"` : rendered;
}

export async function run(stage, {
  expectedCsv = EXPECTED_CSV,
  mappingDir = MAPPING_DIR,
  judgeDir = JUDGE_DIR,
  outputCsv = OUTPUT_CSV,
} = {}) {
  const expectedByControl = await loadExpected(expectedCsv);
  const rows = [];
  for (const [controlId, expected] of expectedByControl) {
    const resultPath = path.join(mappingDir, `${controlId}.json`);
    try {
      await readFile(resultPath);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const predicted = stage === 'judge'
      ? await loadJudgePrediction(controlId, mappingDir, judgeDir)
      : await loadRawPrediction(controlId, mappingDir);
    rows.push({
      control_id: controlId,
      expected: [...expected].sort().join(';'),
      predicted: [...predicted].sort().join(';'),
      ...scores(expected, predicted),
    });
  }

  if (!rows.length) throw new Error('No benchmark rows found.');
  const aggregate = summarize(rows);
  console.log(`\n${stage.toUpperCase()} BENCHMARK`);
  console.log('='.repeat(40));
  for (const [name, value] of Object.entries(aggregate)) {
    console.log(`${name.padEnd(20)}: ${(value * 100).toFixed(2)}%`);
  }

  const fields = Object.keys(rows[0]);
  const csv = [
    fields.map((field) => csvCell(field, field)).join(','),
    ...rows.map((row) => fields.map((field) => csvCell(row[field], field)).join(',')),
  ].join('\n') + '\n';
  await writeFile(outputCsv, csv);
  console.log(`\nPer-control results: ${outputCsv}`);
  return { rows, aggregate };
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  try {
    await run('raw');
    await run('judge');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
