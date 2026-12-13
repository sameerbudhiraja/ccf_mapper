import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROJECT_ROOT } from '../config/settings.js';
import { getLLM } from './chat/client.js';
import { runMapping } from './engine/mapping_loop.js';
import { loadAndFlattenSafeguards } from './loader/external_controls.js';
import { loadInternalControls } from './loader/internal_controls.js';

export async function main() {
  const modelName = process.env.LLM_MODEL;
  if (!modelName) {
    console.error('ERROR: LLM_MODEL is not set in .env');
    process.exitCode = 1;
    return;
  }

  const internalPath = path.join(PROJECT_ROOT, 'data/input/internal_controls/adobe_internal_controls.json');
  const externalPath = path.join(PROJECT_ROOT, 'data/cache/extracted_controls/CIS_controls_pi.json');
  const resultsDir = path.join(PROJECT_ROOT, 'src/mapping/results');

  console.log('Loading internal controls ...');
  const internalControls = await loadInternalControls(internalPath);
  console.log(`  ${internalControls.length} internal controls loaded`);
  console.log('Loading and flattening external safeguards ...');
  const safeguards = await loadAndFlattenSafeguards(externalPath);
  console.log(`  ${safeguards.length} safeguards loaded`);

  const llm = getLLM();
  console.log(`\nStarting mapping with model: ${modelName} (via Ollama)`);
  console.log(`Results directory: ${resultsDir}\n`);
  await runMapping(internalControls, safeguards, resultsDir, llm);
  console.log('\nMapping complete.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
