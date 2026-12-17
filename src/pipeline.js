import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as settings from './config/settings.js';
import { getLLM } from './mapping/chat/client.js';
import { runMapping } from './mapping/engine/mapping_loop.js';
import { loadAndFlattenSafeguards } from './mapping/loader/external_controls.js';
import { loadInternalControls } from './mapping/loader/internal_controls.js';
import { MAPPING_SYSTEM_PROMPT } from './prompts/system_prompt.js';

const PROJECT_ROOT = settings.PROJECT_ROOT;

function mappingPaths() {
  return {
    internalPath: path.join(PROJECT_ROOT, 'data/input/internal_controls/adobe_internal_controls.json'),
    externalPath: path.join(PROJECT_ROOT, 'data/cache/extracted_controls/CIS_controls_pi.json'),
    mappingResultsDir: settings.MAPPING_OUTPUT_DIR,
  };
}

function printSummary(title, summary) {
  console.log(title);
  for (const [key, value] of Object.entries(summary)) console.log(`  ${key}: ${value}`);
}

export function parseArgs(args) {
  const parsed = {
    maxControls: 317,
    runJudge: false,
    runReview: false,
    reviewerName: 'reviewer',
    buildFinal: false,
  };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') {
      parsed.help = true;
    } else if (argument === '--run-judge') {
      parsed.runJudge = true;
    } else if (argument === '--run-review') {
      parsed.runReview = true;
    } else if (argument === '--build-final') {
      parsed.buildFinal = true;
    } else if (argument === '--max-controls' || argument === '--reviewer-name') {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`Argument ${argument} requires a value`);
      }
      index += 1;
      if (argument === '--max-controls') {
        if (!/^-?\d+$/.test(value)) throw new Error('--max-controls must be an integer');
        parsed.maxControls = Number(value);
      } else {
        parsed.reviewerName = value;
      }
    } else {
      throw new Error(`Unrecognized argument: ${argument}`);
    }
  }
  return parsed;
}

function printHelp() {
  console.log(`CCF mapping pipeline

Options:
  --max-controls <n>   Limit the run to the first N controls (default: 317)
  --run-judge          Run the LLM judge after mapping
  --run-review         Run the human review CLI after judging
  --reviewer-name <n>  Reviewer name stored in audit fields (default: reviewer)
  --build-final        Build final output from an existing completed review queue
  --help               Show this help`);
}

export async function runPipeline(args) {
  console.log('\n=== CCF Mapper Pipeline ===\n');
  if (args.buildFinal) {
    const { buildFinalOutput, writeFinalOutput } = await import('./review/final_output_builder.js');
    const finalOutput = await buildFinalOutput(settings.REVIEW_QUEUE_DIR);
    await writeFinalOutput(finalOutput, settings.FINAL_OUTPUT_DIR);
    printSummary('Final Output Statistics:', finalOutput.statistics ?? {});
    return;
  }

  const modelName = process.env.LLM_MODEL;
  if (!modelName) {
    console.error('ERROR: LLM_MODEL is not set in .env');
    process.exitCode = 1;
    return;
  }

  const { internalPath, externalPath, mappingResultsDir } = mappingPaths();
  console.log('Loading internal controls ...');
  let internalControls = await loadInternalControls(internalPath);
  console.log(`  ${internalControls.length} internal controls loaded`);
  if (args.maxControls !== null && args.maxControls > 0) {
    internalControls = internalControls.slice(0, args.maxControls);
    console.log(`  limiting run to first ${internalControls.length} controls`);
  }
  const selectedControlIds = new Set(
    internalControls
      .map((control) => control['CCF ID'] ?? control.internal_control_id ?? control.id)
      .filter(Boolean),
  );

  console.log('Loading and flattening external safeguards ...');
  const safeguards = await loadAndFlattenSafeguards(externalPath);
  console.log(`  ${safeguards.length} safeguards loaded`);
  const llm = getLLM();
  const provider = process.env.LLM_PROVIDER;
  console.log(`\nStarting mapping with model: ${modelName} (via ${provider})`);
  console.log(`Results directory: ${mappingResultsDir}\n`);
  await runMapping(internalControls, safeguards, mappingResultsDir, llm);

  if (args.runJudge) {
    const { JudgeLoop } = await import('./judge/judge_loop.js');
    const judgeLoop = new JudgeLoop({
      mappingResultsDir,
      judgeOutputDir: settings.JUDGE_OUTPUT_DIR,
      internalControls,
      externalCatalog: safeguards,
      llmClient: llm,
      systemRulesSummary: MAPPING_SYSTEM_PROMPT,
      targetControlIds: selectedControlIds,
    });
    printSummary('Judge Summary:', await judgeLoop.run());
  }

  if (args.runReview) {
    const { loadAllJudgeResults } = await import('./judge/judge_reader.js');
    const { runReviewSession } = await import('./review/human_review_cli.js');
    const { buildReviewQueue } = await import('./review/queue_builder.js');
    const { saveQueue } = await import('./review/queue_writer.js');
    const judgeResults = (await loadAllJudgeResults(settings.JUDGE_OUTPUT_DIR))
      .filter((result) => selectedControlIds.has(result.internal_control_id));
    if (!judgeResults.length) {
      console.error('ERROR: No judge output found. Run with --run-judge first or provide existing judge results.');
      process.exitCode = 1;
      return;
    }
    const queueData = await buildReviewQueue(
      judgeResults,
      internalControls,
      safeguards,
      mappingResultsDir,
    );
    await saveQueue(queueData, settings.REVIEW_QUEUE_DIR);
    await runReviewSession(settings.REVIEW_QUEUE_DIR, args.reviewerName);
  }
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const args = parseArgs(argv);
    if (args.help) {
      printHelp();
      return;
    }
    await runPipeline(args);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await main();
}
