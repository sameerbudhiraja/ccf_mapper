import { readFile } from 'node:fs/promises';

export async function loadInternalControls(filepath) {
  return JSON.parse(await readFile(filepath, 'utf8'));
}
