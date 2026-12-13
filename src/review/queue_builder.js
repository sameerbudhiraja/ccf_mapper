import { readdirSync, readFileSync } from "node:fs";
import { join, parse } from "node:path";
import { randomUUID } from "node:crypto";

function get(object, key) {
  return Object.hasOwn(object, key) ? object[key] : null;
}

function getDefault(object, key, fallback) {
  return Object.hasOwn(object, key) ? object[key] : fallback;
}

function firstTruthy(...values) {
  return values.find(Boolean) ?? null;
}

function pythonString(value) {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  return String(value);
}

function indexValue(index, key) {
  return Object.hasOwn(index, key) ? index[key] : null;
}

function loadMappingResults(mappingResultsDir) {
  const mappingResults = Object.create(null);
  const resultFiles = readdirSync(mappingResultsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort();

  for (const filename of resultFiles) {
    const resultFile = join(mappingResultsDir, filename);
    const payload = JSON.parse(readFileSync(resultFile, "utf8"));
    const controlId = payload.internal_control_id || parse(filename).name;
    mappingResults[controlId] = payload;
  }

  return mappingResults;
}

function buildInternalIndex(internalControlsDb) {
  if (internalControlsDb !== null && typeof internalControlsDb === "object" && !Array.isArray(internalControlsDb)) {
    return internalControlsDb;
  }

  const index = Object.create(null);
  for (const control of internalControlsDb) {
    const controlId = control["CCF ID"] || control.internal_control_id || control.id;
    if (controlId) {
      index[controlId] = control;
    }
  }
  return index;
}

function buildExternalIndex(externalControlsDb) {
  const index = Object.create(null);

  if (Array.isArray(externalControlsDb)) {
    for (const control of externalControlsDb) {
      const controlId = control.safeguard_id || control.external_id || control.id;
      if (controlId) {
        index[controlId] = control;
      }
    }
    return index;
  }

  const controls = externalControlsDb !== null && typeof externalControlsDb === "object"
    ? getDefault(externalControlsDb, "controls", [])
    : [];
  for (const control of controls) {
    for (const safeguard of getDefault(control, "safeguards", [])) {
      const safeguardId = safeguard.safeguard_id;
      if (!safeguardId) {
        continue;
      }
      index[safeguardId] = {
        ...safeguard,
        framework: get(externalControlsDb, "framework"),
        control_id: get(control, "control_id"),
        control_title: get(control, "control_title"),
        control_description: get(control, "control_description"),
      };
    }
  }

  return index;
}

export function build_review_queue(judgeResults, internalControlsDb, externalControlsDb, mappingResultsDir) {
  const mappingResults = loadMappingResults(mappingResultsDir);
  const internalIndex = buildInternalIndex(internalControlsDb);
  const externalIndex = buildExternalIndex(externalControlsDb);

  const acceptedResults = [];
  const reviewQueue = [];
  const quarantineQueue = [];

  for (const judgeResult of judgeResults) {
    const controlId = get(judgeResult, "internal_control_id");
    const verdict = get(judgeResult, "overall_verdict");
    const falseNegatives = judgeResult.false_negatives || [];

    const mappingPayload = indexValue(mappingResults, controlId) || {
      internal_control_id: controlId,
      mappings: [],
    };

    if (verdict === "APPROVED" && falseNegatives.length === 0) {
      acceptedResults.push(mappingPayload);
      continue;
    }

    const perMappingVerdicts = Object.create(null);
    for (const item of getDefault(judgeResult, "per_mapping_verdicts", [])) {
      if (item.external_id) {
        perMappingVerdicts[item.external_id] = item;
      }
    }

    const mappingsForReview = [];
    for (const mapping of getDefault(mappingPayload, "mappings", [])) {
      const externalId = firstTruthy(mapping.safeguard_id, mapping.external_id, mapping.id);
      const judgeMapping = perMappingVerdicts[externalId] || {};
      const externalControl = indexValue(externalIndex, externalId) || { safeguard_id: externalId };
      mappingsForReview.push({
        external_control: externalControl,
        mapping_type: firstTruthy(mapping.mapping, get(mapping, "mapping_type")),
        mapper_rationale: firstTruthy(mapping.reason, get(mapping, "mapper_rationale")),
        judge_verdict: get(judgeMapping, "verdict"),
        judge_rationale_rating: get(judgeMapping, "rationale_rating"),
        judge_rule_violations: getDefault(judgeMapping, "rule_violations", []),
        judge_note: get(judgeMapping, "judge_note"),
        human_decision: null,
        human_note: null,
      });
    }

    const flaggedFalseNegatives = [];
    for (const item of falseNegatives) {
      const externalId = get(item, "external_id");
      const externalControl = indexValue(externalIndex, externalId) || {
        external_id: externalId,
        external_title: get(item, "external_title"),
      };
      flaggedFalseNegatives.push({
        external_control: externalControl,
        judge_reason: get(item, "reason_should_be_included"),
        human_decision: null,
        human_note: null,
      });
    }

    const quarantineReason = get(judgeResult, "quarantine_reason");
    const recoveryHint = get(judgeResult, "recovery_hint");
    const quarantineBanner = verdict === "QUARANTINED"
      ? `${pythonString(quarantineReason)} | ${pythonString(recoveryHint)}`
      : null;

    const reviewCard = {
      review_id: randomUUID(),
      status_tag: verdict === "QUARANTINED" ? "QUARANTINED" : "WARNING",
      quarantine_banner: quarantineBanner,
      judge_overall_summary: get(judgeResult, "overall_summary"),
      judge_confidence: get(judgeResult, "overall_confidence"),
      internal_control: indexValue(internalIndex, controlId) || { "CCF ID": controlId },
      mappings_for_review: mappingsForReview,
      flagged_false_negatives: flaggedFalseNegatives,
      review_completed: false,
      reviewed_by: null,
      reviewed_at: null,
      quarantine_reason: quarantineReason,
      recovery_hint: recoveryHint,
    };

    if (verdict === "QUARANTINED") {
      quarantineQueue.push(reviewCard);
    } else {
      reviewQueue.push(reviewCard);
    }
  }

  return {
    accepted_results: acceptedResults,
    review_queue: reviewQueue,
    quarantine_queue: quarantineQueue,
    summary: {
      total_controls: judgeResults.length,
      auto_approved: acceptedResults.length,
      review_required: reviewQueue.length,
      quarantined: quarantineQueue.length,
    },
  };
}

export { build_review_queue as buildReviewQueue };
