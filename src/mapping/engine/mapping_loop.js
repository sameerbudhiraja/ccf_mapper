import { mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { getLLM } from '../../mapping/chat/client.js';
import { buildChainInput } from '../../mapping/chat/prompt_builder.js';
import { saveResult } from '../../mapping/output/result_writer.js';

function isMappingList(value) {
  if (Array.isArray(value)) {
    return value.every((item) => item && typeof item === 'object' && !Array.isArray(item))
      ? value
      : null;
  }
  return value && typeof value === 'object' && Array.isArray(value.mappings)
    && value.mappings.every((item) => item && typeof item === 'object' && !Array.isArray(item))
    ? value.mappings
    : null;
}

// check for balanced bracket for valid JSON
function balancedJsonValues(text) {
  const found = [];
  for (let start = 0; start < text.length; start += 1) {
    const opening = text[start];
    if (opening !== '[' && opening !== '{') continue;

    const stack = [];
    let inString = false;
    let escaped = false;
    for (let end = start; end < text.length; end += 1) {
      const character = text[end];
      if (inString) {
        if (escaped) escaped = false;
        else if (character === '\\') escaped = true;
        else if (character === '"') inString = false;
        continue;
      }
      if (character === '"') {
        inString = true;
      } else if (character === '[' || character === '{') {
        stack.push(character);
      } else if (character === ']' || character === '}') {
        const expected = character === ']' ? '[' : '{';
        if (stack.pop() !== expected) break;
        if (stack.length === 0) {
          found.push(text.slice(start, end + 1));
          break;
        }
      }
    }
  }
  return found;
}

// combine isMappingList and balancedJsonValues 
export function extractJsonPayload(text) {
  const candidates = [text, ...text.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi).map((match) => match[1])];
  for (const candidate of candidates) {
    try {
      const mappings = isMappingList(JSON.parse(candidate));
      if (mappings) return mappings;
    } catch {}
  }

  for (const candidate of balancedJsonValues(text)) {
    try {
      const mappings = isMappingList(JSON.parse(candidate));
      if (mappings) return mappings;
    } catch {}
  }

  const excerpt = text.trim().replace(/\n/g, ' ').slice(0, 180);
  throw new Error(`Unable to extract JSON mappings from model output: ${excerpt}`);
}

// validate the response
export function parseRawMappings(response) {
  if (typeof response === 'string') return extractJsonPayload(response);
  if (typeof response?.content === 'string') return extractJsonPayload(response.content);
  if (Array.isArray(response?.content)) {
    const textParts = response.content.filter((part) => typeof part === 'string');
    if (textParts.length) return extractJsonPayload(textParts.join('\n'));
  }
  const typeName = response?.constructor?.name ?? typeof response;
  throw new Error(`Unsupported LLM response type for parsing: ${typeName}`);
}

// Only Full, Partial is allowed
export function filterMappings(rawMappings, framework) {
  return rawMappings.flatMap((mapping) => {
    const safeguardId = mapping.safeguard_id;
    if (!['FULL', 'PARTIAL'].includes(mapping.mapping) || !safeguardId) return [];
    return [{
      safeguard_id: safeguardId,
      framework,
      mapping: mapping.mapping,
      reason: mapping.reason ?? '',
    }];
  });
}

export async function runMapping(internalControls, safeguards, resultsDir, llm = null, maxRetries = 2) {
  await mkdir(resultsDir, { recursive: true });
  const client = llm ?? getLLM();
  const framework = safeguards[0]?.framework ?? 'Unknown';
  const total = internalControls.length;

  for (const [index, control] of internalControls.entries()) {
    const controlId = control['CCF ID'];
    const resultPath = path.join(resultsDir, `${controlId}.json`);
    try {
      await access(resultPath);
      console.log(`[${index + 1}/${total}] ${controlId} — already exists, skipping`);
      continue;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    console.log(`[${index + 1}/${total}] Processing ${controlId} ...`);
    const messages = buildChainInput(control, safeguards);
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      try {
        const response = await client.invoke(messages);
        const mappings = filterMappings(parseRawMappings(response), framework);
        await saveResult(resultPath, controlId, control['Control Name'], mappings);
        console.log(`  -> ${mappings.length} mappings saved`);
        break;
      } catch (error) {
        console.log(`  Attempt ${attempt}/${maxRetries} failed: ${error.message}`);
        if (attempt === maxRetries) {
          console.log(`  SKIPPED ${controlId} after ${maxRetries} failed attempts`);
        }
      }
    }
  }
}
