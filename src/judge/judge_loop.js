import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { JUDGE_SYSTEM_PROMPT } from '../prompts/judge_prompt.js';
import { getLLM } from '../mapping/chat/client.js';
import { setupLogger } from '../utils/logger.js';
import { writeJudgeResult } from './judge_writer.js';

function extractJsonObject(text) {
  const candidates = [text, ...text.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi).map((match) => match[1])];
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {}
  }

  for (let start = 0; start < text.length; start += 1) {
    if (text[start] !== '{') continue;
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
      if (character === '"') inString = true;
      else if (character === '{' || character === '[') stack.push(character);
      else if (character === '}' || character === ']') {
        if (stack.pop() !== (character === '}' ? '{' : '[')) break;
        if (!stack.length) {
          try {
            const parsed = JSON.parse(text.slice(start, end + 1));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
          } catch {}
          break;
        }
      }
    }
  }

  const excerpt = text.trim().replace(/\n/g, ' ').slice(0, 180);
  throw new Error(`Unable to extract judge JSON object from model output: ${excerpt}`);
}

function parseJudgeResponse(response) {
  if (typeof response === 'string') return extractJsonObject(response);
  if (typeof response?.content === 'string') return extractJsonObject(response.content);
  if (Array.isArray(response?.content)) {
    const parts = response.content.filter((part) => typeof part === 'string');
    if (parts.length) return extractJsonObject(parts.join('\n'));
  }
  const typeName = response?.constructor?.name ?? typeof response;
  throw new Error(`Unsupported LLM response type for parsing: ${typeName}`);
}

function indexByControl(controls, candidates) {
  const index = new Map();
  for (const control of controls) {
    const id = candidates.map((key) => control[key]).find(Boolean);
    if (id) index.set(id, control);
  }
  return index;
}

function buildExternalCatalogSummary(externalCatalog) {
  return externalCatalog.flatMap((control) => {
    const id = control.safeguard_id ?? control.external_id ?? control.id;
    if (!id) return [];
    return [{
      id,
      title: control.safeguard_title ?? control.external_title ?? control.title ?? '',
      description: control.safeguard_description ?? control.external_description ?? control.description ?? '',
    }];
  });
}

function buildMappedResults(mappingPayload, externalIndex) {
  return (mappingPayload.mappings ?? []).map((mapping) => {
    const externalId = mapping.safeguard_id ?? mapping.external_id ?? mapping.id;
    const externalControl = externalIndex.get(externalId) ?? {};
    return {
      external_id: externalId,
      external_title: externalControl.safeguard_title ?? externalControl.external_title ?? externalControl.title ?? '',
      external_description: externalControl.safeguard_description ?? externalControl.external_description ?? externalControl.description ?? '',
      mapping_type: mapping.mapping ?? mapping.mapping_type,
      mapper_rationale: mapping.reason ?? mapping.mapper_rationale ?? '',
    };
  });
}

function quarantinedFallback(controlId, reason, recoveryHint) {
  return {
    internal_control_id: controlId,
    overall_verdict: 'QUARANTINED',
    overall_confidence: 0.0,
    overall_summary: 'Mapping was quarantined due to judge stage processing failure.',
    per_mapping_verdicts: [],
    false_negatives: [],
    quarantine_reason: reason,
    recovery_hint: recoveryHint,
  };
}

function incrementSummary(summary, verdict) {
  if (verdict === 'APPROVED') summary.approved += 1;
  else if (verdict === 'APPROVED_WITH_WARNINGS') summary.approved_with_warnings += 1;
  else summary.quarantined += 1;
}

export class JudgeLoop {
  constructor({
    mappingResultsDir,
    judgeOutputDir,
    internalControls,
    externalCatalog,
    llmClient,
    systemRulesSummary,
    targetControlIds = null,
  }) {
    this.mappingResultsDir = mappingResultsDir;
    this.judgeOutputDir = judgeOutputDir;
    this.internalIndex = indexByControl(internalControls, ['CCF ID', 'internal_control_id', 'id']);
    this.externalIndex = indexByControl(externalCatalog, ['safeguard_id', 'external_id', 'id']);
    this.externalCatalogSummary = buildExternalCatalogSummary(externalCatalog);
    this.llmClient = llmClient ?? getLLM();
    this.systemRulesSummary = systemRulesSummary;
    this.targetControlIds = targetControlIds;
    this.logger = setupLogger('judge');
  }

  async run() {
    let names;
    try {
      names = await readdir(this.mappingResultsDir);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      names = [];
    }
    const mappingNames = names
      .filter((name) => name.endsWith('.json'))
      .sort()
      .filter((name) => !this.targetControlIds || this.targetControlIds.has(path.basename(name, '.json')));
    const summary = { total: mappingNames.length, approved: 0, approved_with_warnings: 0, quarantined: 0 };

    for (const [index, name] of mappingNames.entries()) {
      const mappingPayload = JSON.parse(await readFile(path.join(this.mappingResultsDir, name), 'utf8'));
      const controlId = mappingPayload.internal_control_id ?? path.basename(name, '.json');
      const judgePath = path.join(this.judgeOutputDir, `${controlId}_judge.json`);
      let existing;
      try {
        existing = JSON.parse(await readFile(judgePath, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (existing) {
        this.logger.info(`[%s/%s] %s — judge result exists, skipping`, index + 1, mappingNames.length, controlId);
        incrementSummary(summary, existing.overall_verdict);
        continue;
      }

      const internalControl = this.internalIndex.get(controlId);
      if (!internalControl) {
        this.logger.error(`[%s/%s] %s — internal control not found`, index + 1, mappingNames.length, controlId);
        const fallback = quarantinedFallback(
          controlId,
          'Internal control not found for judge input',
          'Verify internal controls source and re-run judge for this control.',
        );
        await writeJudgeResult(fallback, this.judgeOutputDir);
        incrementSummary(summary, fallback.overall_verdict);
        continue;
      }

      const payload = {
        internal_control: internalControl,
        mapped_results: buildMappedResults(mappingPayload, this.externalIndex),
        system_rules_summary: this.systemRulesSummary,
        full_external_catalog: this.externalCatalogSummary,
      };
      this.logger.info(`[%s/%s] Judging %s`, index + 1, mappingNames.length, controlId);
      let result;
      try {
        const response = await this.llmClient.invoke([
          { role: 'system', content: JUDGE_SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(payload, null, 2) },
        ]);
        result = parseJudgeResponse(response);
      } catch (error) {
        this.logger.error(`Judge call failed for %s: %s`, controlId, error.message);
        result = quarantinedFallback(
          controlId,
          'Judge LLM returned unparseable response',
          'Re-run judge for this control.',
        );
      }

      result.internal_control_id ??= controlId;
      await writeJudgeResult(result, this.judgeOutputDir);
      incrementSummary(summary, result.overall_verdict);
    }
    this.logger.info('Judge summary: %s', summary);
    return summary;
  }
}
