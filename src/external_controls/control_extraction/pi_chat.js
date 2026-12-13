import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROJECT_ROOT } from '../../config/settings.js';
import { PageIndexClient } from '../../utils/pageindex.js';

const ACTIVE_FRAMEWORK = process.env.ACTIVE_FRAMEWORK ?? 'ISO27001';
const FRAMEWORKS = {
  CIS: {
    docId: 'pi-cmmlkg7qz008p74qnuc5kwai7',
    outputFile: 'CIS_controls.json',
    label: 'CIS Controls v8.1',
    items: Array.from({ length: 18 }, (_, index) => String(index + 1)),
    itemName: 'Control',
    resultKey: 'controls',
    prompt: `Extract CIS Control {item} from this document.

Return a JSON object with these fields:
- control_id (string, e.g. "1")
- control_title (string)
- control_description (string — the Overview text)
- safeguards (array of objects with: safeguard_id, safeguard_title, safeguard_description)

Preserve the original wording from the document.
Return strictly valid JSON only. Do not return any text other than the JSON object.`,
  },
  ISO27001: {
    docId: 'pi-cmmrhkfbt003h6gpizq6bya0a',
    outputFile: 'ISO27001_2022.json',
    label: 'ISO 27001:2022',
    items: ['5', '6', '7', '8'],
    itemName: 'Clause',
    resultKey: 'clauses',
    prompt: `Extract all controls under clause {item} from this ISO 27001:2022 document.

Return a JSON object with these fields:
- clause_id (string, e.g. "5")
- clause_title (string, e.g. "Organizational Controls")
- controls (array of objects with: control_id, control_title, control_description, purpose)

Where:
- control_id: the full identifier exactly as written in the document (e.g. "5.1", "5.2", "6.1")
- control_title: the short title of the control
- control_description: the main control text (what shall be done)
- purpose: the stated purpose of the control if available, otherwise omit the field

Important: Do NOT add any "A." prefix to control IDs. Use the exact numbering from the document.
Preserve the original wording from the document.
Return strictly valid JSON only. Do not return any text other than the JSON object.`,
  },
};

function stripCodeFences(text) {
  let cleaned = text.trim();
  if (cleaned.startsWith('```')) {
    const firstNewline = cleaned.indexOf('\n');
    cleaned = firstNewline === -1 ? cleaned.slice(3) : cleaned.slice(firstNewline + 1);
    if (cleaned.endsWith('```')) cleaned = cleaned.slice(0, -3);
  }
  return cleaned.trim();
}

function parseResult(raw) {
  return JSON.parse(stripCodeFences(raw));
}

async function extractWithStreaming(client, prompt, docId) {
  let fullResponse = '';
  for await (const chunk of client.chatCompletionsStream(
    [{ role: 'user', content: prompt }],
    { docId },
  )) {
    fullResponse += chunk;
  }
  return fullResponse;
}

export async function extractWithPageIndex(frameworkName = ACTIVE_FRAMEWORK) {
  const config = FRAMEWORKS[frameworkName];
  if (!config) throw new Error(`Unknown framework ${frameworkName}; expected CIS or ISO27001.`);
  const outputFile = path.join(PROJECT_ROOT, 'data/cache/extracted_controls', config.outputFile);
  await mkdir(path.dirname(outputFile), { recursive: true });

  const client = new PageIndexClient();
  console.log(`Framework : ${config.label}`);
  console.log(`Output    : ${outputFile}`);
  console.log('\nChecking document status...');
  for (;;) {
    const document = await client.getDocument(config.docId);
    if (document.status === 'completed') {
      console.log(`Document ready! (${document.pageNum ?? '?'} pages)`);
      break;
    }
    if (document.status === 'failed') {
      throw new Error(`Document processing failed: ${JSON.stringify(document)}`);
    }
    console.log(`Document status: ${document.status} — waiting...`);
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }

  const allResults = [];
  for (const [index, item] of config.items.entries()) {
    const prompt = config.prompt.replace('{item}', item);
    console.log(`\nExtracting ${config.itemName} ${item} (${index + 1}/${config.items.length}) ...`);
    let result = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const backoff = 10_000 * (2 ** attempt);
      try {
        const response = await client.chatCompletions(
          [{ role: 'user', content: prompt }],
          { docId: config.docId },
        );
        result = response.choices?.[0]?.message?.content;
        if (typeof result !== 'string') throw new Error('PageIndex response did not contain message content');
        const parsed = parseResult(result);
        if (Array.isArray(parsed)) allResults.push(...parsed);
        else if (parsed && typeof parsed === 'object') allResults.push(parsed);
        console.log(`  OK — extracted ${config.itemName} ${item}`);
        break;
      } catch (error) {
        if (error instanceof SyntaxError) {
          if (attempt === 0) {
            console.log('  JSON parse failed, retrying with streaming...');
            try {
              result = await extractWithStreaming(client, prompt, config.docId);
              const parsed = parseResult(result);
              if (Array.isArray(parsed)) allResults.push(...parsed);
              else if (parsed && typeof parsed === 'object') allResults.push(parsed);
              console.log(`  OK — extracted ${config.itemName} ${item} (via streaming)`);
              break;
            } catch (streamError) {
              if (!(streamError instanceof SyntaxError)) {
                console.log(`  Attempt ${attempt + 1}/5 failed: ${streamError.message}`);
                if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, backoff));
                else console.log(`  SKIPPED ${config.itemName} ${item} after 5 failed attempts.`);
                continue;
              }
            }
          }
          console.log(`  Attempt ${attempt + 1}/5: JSON parse error`);
          if (attempt === 4) {
            allResults.push({ id: item, raw: result, parse_error: true });
            console.log(`  Saved raw response for ${config.itemName} ${item}`);
          }
          continue;
        }

        const message = error.message;
        const isTimeout = ['504', 'gateway time-out', 'timeout'].some((phrase) =>
          message.toLowerCase().includes(phrase));
        if (isTimeout) {
          console.log(`  Attempt ${attempt + 1}/5: timeout — retrying in ${backoff / 1000}s...`);
        } else {
          console.log(`  Attempt ${attempt + 1}/5 failed: ${message}`);
        }
        if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, backoff));
        else console.log(`  SKIPPED ${config.itemName} ${item} after 5 failed attempts.`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  const output = { framework: config.label, [config.resultKey]: allResults };
  await writeFile(outputFile, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`\nDone. ${allResults.length} ${config.resultKey} saved to ${outputFile}`);
  return output;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  extractWithPageIndex().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
