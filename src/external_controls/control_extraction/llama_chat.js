import 'dotenv/config';
import 'dotenv/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROJECT_ROOT } from '../../config/settings.js';
import { ollamaChat } from '../../utils/ollama.js';

const ACTIVE_FRAMEWORK = process.env.ACTIVE_FRAMEWORK ?? 'ISO27001';
const FRAMEWORKS = {
  CIS: {
    docTree: 'CIS_doc_tree.md',
    output: 'CIS_controls.json',
    label: 'CIS Controls v8',
    itemName: 'Control',
    resultKey: 'controls',
    split: 'cis',
    prompt: `You are a compliance framework document parser.

Your task is to analyze the document section below and extract ALL cybersecurity or compliance controls and their safeguards (sub-controls). Convert the extracted information into a structured JSON format.

STRICT EXTRACTION RULES:

1. Extract controls EXACTLY as written in the document.
2. Do NOT summarize, modify, paraphrase, or infer text.
3. Preserve the hierarchy: Control → Safeguards (Sub-controls).
4. Maintain the exact numbering format used in the document.
   Examples: "1", "2", "1.1", "1.2", "6.6".
5. Safeguards must be assigned to the correct parent control.
6. If a control does not contain safeguards, return an empty array [].
7. If a description is not present, return null.
8. If the document contains tables, treat each row as a potential control or safeguard.
9. Extract EVERY control appearing in the text.
10. Preserve the original wording for titles and descriptions.
11. Descriptions must contain the full paragraph text associated with the control or safeguard.
12. Do NOT invent missing information.
13. Ignore unrelated explanatory text that is not part of a control definition.
14. Output ONLY valid JSON — no markdown, no comments, no explanations.

EXPECTED OUTPUT FORMAT:

{{
  "framework": "CIS Controls v8",
  "controls": [
    {{
      "control_family": "string or null",
      "control_id": "string",
      "control_title": "string",
      "control_description": "string or null",
      "safeguards": [
        {{
          "safeguard_id": "string",
          "safeguard_title": "string",
          "safeguard_description": "string or null"
        }}
      ]
    }}
  ]
}}

VALIDATION REQUIREMENTS:

- Safeguard IDs must match their control hierarchy.
- Safeguards must belong to the correct control.
- Maintain the exact numbering format found in the document.
- Preserve the exact wording from the document.
- Extract ALL controls present in the text.

Return ONLY the JSON object.

--- SECTION START ---
{section}
--- SECTION END ---`,
  },
  ISO27001: {
    docTree: 'ISO27001_doc_tree.md',
    output: 'ISO27001_2022.json',
    label: 'ISO 27001:2022',
    itemName: 'Clause',
    resultKey: 'clauses',
    split: 'iso27001',
    prompt: `You are a compliance framework document parser.

Your task is to analyze the document section below and extract ALL information security controls from this ISO 27001:2022 clause. Convert the extracted information into a structured JSON format.

STRICT EXTRACTION RULES:

1. Extract controls EXACTLY as written in the document.
2. Do NOT summarize, modify, paraphrase, or infer text.
3. Preserve the hierarchy: Clause → Controls.
4. Maintain the exact numbering format used in the document.
   Examples: "5", "5.1", "5.2", "6.1", "8.34".
5. Do NOT add any "A." prefix to control IDs — use the exact numbering from the document.
6. If a control does not contain sub-controls, return an empty array [].
7. If a description or purpose is not present, return null.
8. Extract EVERY control appearing in the text.
9. Preserve the original wording for titles and descriptions.
10. Descriptions must contain the full paragraph text associated with the control.
11. Do NOT invent missing information.
12. Output ONLY valid JSON — no markdown, no comments, no explanations.

EXPECTED OUTPUT FORMAT:

{{
  "clause_id": "string (e.g. '5')",
  "clause_title": "string (e.g. 'Organizational Controls')",
  "controls": [
    {{
      "control_id": "string (e.g. '5.1')",
      "control_title": "string",
      "control_description": "string or null",
      "purpose": "string or null"
    }}
  ]
}}

VALIDATION REQUIREMENTS:

- Control IDs must match their clause hierarchy (e.g. clause "6" → controls "6.1", "6.2" ...).
- Do NOT prefix IDs with "A." — use exact document numbering.
- Preserve the exact wording from the document.
- Extract ALL controls present in the text.

Return ONLY the JSON object.

--- SECTION START ---
{section}
--- SECTION END ---`,
  },
};

function extractTextFields(content) {
  const texts = [];
  let index = 0;
  while (index < content.length) {
    const textIndex = content.indexOf('text:', index);
    if (textIndex === -1) break;
    let cursor = textIndex + 5;
    while (cursor < content.length && [' ', '\t'].includes(content[cursor])) cursor += 1;
    if (cursor >= content.length || !['"', "'"].includes(content[cursor])) {
      index = cursor + 1;
      continue;
    }
    const quote = content[cursor];
    cursor += 1;
    const start = cursor;
    while (cursor < content.length) {
      if (content[cursor] === '\\' && cursor + 1 < content.length) {
        cursor += 2;
        continue;
      }
      if (content[cursor] === quote) break;
      cursor += 1;
    }
    const raw = content.slice(start, cursor)
      .replaceAll('\\n', '\n')
      .replaceAll('\\t', '\t')
      .replaceAll("\\'", "'")
      .replaceAll('\\"', '"')
      .replaceAll('\\\\', '\\');
    texts.push(raw);
    index = cursor + 1;
  }
  return texts;
}

export function splitCis(fullText) {
  const matches = [...fullText.matchAll(/CONTROL\s+(\d+)\b/g)];
  const sections = new Map();
  for (const [index, match] of matches.entries()) {
    const key = match[1];
    if (sections.has(key)) continue;
    const next = matches.slice(index + 1).find((candidate) => candidate[1] !== key);
    sections.set(key, fullText.slice(match.index, next?.index ?? fullText.length).trim());
  }
  return sections;
}

export function splitIso27001(fullText) {
  const matches = [...fullText.matchAll(/(?:^|\n)([5-8])\s*[–-]\s*\w/g)];
  const sections = new Map();
  for (const [index, match] of matches.entries()) {
    const key = match[1];
    if (sections.has(key)) continue;
    const next = matches[index + 1];
    sections.set(key, fullText.slice(match.index, next?.index ?? fullText.length).trim());
  }
  return sections;
}

function stripCodeFences(text) {
  let cleaned = text.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```\w*\n?/, '').replace(/\n?```$/, '');
  }
  return cleaned.trim();
}

function formatPrompt(prompt, section) {
  return prompt.replaceAll('{{', '{').replaceAll('}}', '}').replace('{section}', section);
}

export async function extractWithOllama(frameworkName = ACTIVE_FRAMEWORK) {
  const config = FRAMEWORKS[frameworkName];
  if (!config) throw new Error(`Unknown framework ${frameworkName}; expected CIS or ISO27001.`);
  const docTreePath = path.join(PROJECT_ROOT, 'data/cache/doc_tree', config.docTree);
  const outputFile = path.join(PROJECT_ROOT, 'data/cache/extracted_controls', config.output);
  await mkdir(path.dirname(outputFile), { recursive: true });

  console.log(`Framework : ${config.label}`);
  console.log(`Doc tree  : ${docTreePath}`);
  console.log(`Output    : ${outputFile}`);
  console.log('\nReading doc tree ...');
  const textBlocks = extractTextFields(await readFile(docTreePath, 'utf8'));
  const fullText = textBlocks.join('\n\n');
  const sections = config.split === 'cis' ? splitCis(fullText) : splitIso27001(fullText);
  console.log(`Found ${sections.size} ${config.itemName.toLowerCase()} sections`);

  const allResults = [];
  const orderedSections = [...sections.entries()].sort(([left], [right]) => Number(left) - Number(right));
  for (const [key, section] of orderedSections) {
    console.log(`\n▸ ${config.itemName} ${key} (${section.length} chars) ...`);
    let result = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const provider = (process.env.LLM_PROVIDER ?? 'ollama').toLowerCase();
        const isOpenRouter = provider === 'openrouter';
        result = await ollamaChat({
          model: process.env.LLM_MODEL ?? 'qwen3.5',
          messages: [{ role: 'user', content: formatPrompt(config.prompt, section) }],
          host: isOpenRouter
            ? (process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1')
            : 'https://ollama.com',
          apiKey: isOpenRouter
            ? (process.env.OPENROUTER_API_KEY ?? process.env.OLLAMA_API_KEY ?? '')
            : (process.env.OLLAMA_API_KEY ?? ''),
        });
        const parsed = JSON.parse(stripCodeFences(result));
        if (Array.isArray(parsed)) allResults.push(...parsed);
        else if (parsed && typeof parsed === 'object') allResults.push(parsed);
        console.log(`  ✓ ${config.itemName} ${key} extracted`);
        break;
      } catch (error) {
        if (error instanceof SyntaxError) {
          console.log(`  Attempt ${attempt + 1}/3: invalid JSON`);
          if (attempt === 2) {
            allResults.push({ id: key, raw: result, parse_error: 'LLM response was not valid JSON' });
          } else {
            await new Promise((resolve) => setTimeout(resolve, 3000));
          }
        } else {
          console.log(`  Attempt ${attempt + 1}/3 failed: ${error.message}`);
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 5000));
          else console.log(`  ✗ Skipped ${config.itemName} ${key}`);
        }
      }
    }
  }

  const output = { framework: config.label, [config.resultKey]: allResults };
  await writeFile(outputFile, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`\nDone — ${allResults.length} ${config.resultKey} saved to ${outputFile}`);
  return output;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  extractWithOllama().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
