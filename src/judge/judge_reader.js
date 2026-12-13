import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export async function loadAllJudgeResults(judgeOutputDir) {
  let names;
  try {
    names = await readdir(judgeOutputDir);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const files = names.filter((name) => name.endsWith('_judge.json')).sort();
  return Promise.all(files.map(async (name) =>
    JSON.parse(await readFile(path.join(judgeOutputDir, name), 'utf8'))));
}

export function splitByVerdict(judgeResults) {
  const buckets = {
    APPROVED: [],
    APPROVED_WITH_WARNINGS: [],
    QUARANTINED: [],
  };
  for (const result of judgeResults) {
    if (Object.hasOwn(buckets, result.overall_verdict)) {
      buckets[result.overall_verdict].push(result);
    }
  }
  return buckets;
}
