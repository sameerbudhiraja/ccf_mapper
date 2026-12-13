import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function writeJudgeResult(result, outputDir) {
  await mkdir(outputDir, { recursive: true });
  const controlId = result.internal_control_id ?? 'unknown_control';
  await writeFile(
    path.join(outputDir, `${controlId}_judge.json`),
    `${JSON.stringify(result, null, 2)}\n`,
  );
}
