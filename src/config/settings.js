import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

export const PROJECT_ROOT = path.resolve(currentDirectory, '../..');
export const DATA_DIR = path.join(PROJECT_ROOT, 'data');
export const INPUT_DIR = path.join(DATA_DIR, 'input');
export const OUTPUT_DIR = path.join(DATA_DIR, 'output');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
export const MAPPING_OUTPUT_DIR = path.join(PROJECT_ROOT, 'output', 'mapping_results');
export const JUDGE_OUTPUT_DIR = path.join(PROJECT_ROOT, 'output', 'judge_results');
export const REVIEW_QUEUE_DIR = path.join(PROJECT_ROOT, 'output', 'review_queue');
export const FINAL_OUTPUT_DIR = path.join(PROJECT_ROOT, 'output', 'final_output');

export const LLM_PROVIDER = process.env.LLM_PROVIDER ?? 'ollama';
export const LLM_MODEL = process.env.LLM_MODEL ?? 'llama3.1:8b';
export const LLM_TEMPERATURE = Number.parseFloat(process.env.LLM_TEMPERATURE ?? '0.0');
export const LLM_MAX_TOKENS = Number.parseInt(process.env.LLM_MAX_TOKENS ?? '2000', 10);
export const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL ?? 'https://ollama.com/v1';
export const OPENROUTER_BASE_URL = process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1';
export const PAGEINDEX_API_KEY = process.env.PAGEINDEX_API_KEY ?? '';
export const CONFIDENCE_THRESHOLD = Number.parseFloat(process.env.CONFIDENCE_THRESHOLD ?? '0.7');
export const MAPPING_STATUSES = ['matched', 'partial', 'not_matched'];
export const BATCH_SIZE = Number.parseInt(process.env.BATCH_SIZE ?? '10', 10);
export const MAX_WORKERS = Number.parseInt(process.env.MAX_WORKERS ?? '4', 10);
