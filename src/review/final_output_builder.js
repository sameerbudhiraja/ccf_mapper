import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { load_queue } from "./queue_writer.js";

function get(object, key) {
  return Object.hasOwn(object, key) ? object[key] : null;
}

function getDefault(object, key, fallback) {
  return Object.hasOwn(object, key) ? object[key] : fallback;
}

function firstTruthy(...values) {
  return values.find(Boolean) ?? null;
}

function buildAuditTrail({
  autoApproved,
  judgeVerdict,
  judgeConfidence,
  humanDecision,
  humanNote,
  reviewedBy,
  reviewedAt,
  wasQuarantined,
  quarantineReason,
}) {
  return {
    auto_approved: autoApproved,
    judge_verdict: judgeVerdict,
    judge_confidence: judgeConfidence,
    human_decision: humanDecision,
    human_note: humanNote,
    reviewed_by: reviewedBy,
    reviewed_at: reviewedAt,
    was_quarantined: wasQuarantined,
    quarantine_reason: quarantineReason,
  };
}

function convertAcceptedResults(acceptedResults, finalOutput, auditTrail) {
  let autoApprovedCount = 0;

  for (const result of acceptedResults) {
    const internalControlId = get(result, "internal_control_id");
    const internalControlName = get(result, "internal_control_name");
    const mappings = result.mappings || [];

    for (const mapping of mappings) {
      const record = {
        internal_control_id: internalControlId,
        internal_control_name: internalControlName,
        external_id: firstTruthy(mapping.safeguard_id, mapping.external_id, mapping.id),
        mapping_type: firstTruthy(mapping.mapping, get(mapping, "mapping_type")),
        mapper_rationale: firstTruthy(mapping.reason, get(mapping, "mapper_rationale")),
        audit_trail: buildAuditTrail({
          autoApproved: true,
          judgeVerdict: "APPROVED",
          judgeConfidence: 1.0,
          humanDecision: null,
          humanNote: null,
          reviewedBy: null,
          reviewedAt: null,
          wasQuarantined: false,
          quarantineReason: null,
        }),
      };
      finalOutput.push(record);
      auditTrail.push(record);
      autoApprovedCount += 1;
    }
  }

  return autoApprovedCount;
}

function processReviewQueueItems(
  queueItems,
  {
    wasQuarantined,
    finalOutput,
    rejectedResults,
    pendingResults,
    auditTrail,
  },
) {
  let humanApproved = 0;
  let humanRejected = 0;
  let falseNegativesAdded = 0;

  for (const card of queueItems) {
    if (!card.review_completed) continue;

    const internalControl = card.internal_control || {};
    const internalControlId = firstTruthy(
      internalControl["CCF ID"],
      internalControl.internal_control_id,
      internalControl.id,
    );
    const reviewedBy = get(card, "reviewed_by");
    const reviewedAt = get(card, "reviewed_at");
    const quarantineReason = get(card, "quarantine_reason");
    const judgeConfidence = get(card, "judge_confidence");

    for (const mapping of card.mappings_for_review || []) {
      const externalControl = mapping.external_control || {};
      const externalId = firstTruthy(
        externalControl.safeguard_id,
        externalControl.external_id,
        externalControl.id,
      );
      const decision = get(mapping, "human_decision");
      const record = {
        internal_control_id: internalControlId,
        internal_control: internalControl,
        external_control: externalControl,
        external_id: externalId,
        mapping_type: get(mapping, "mapping_type"),
        mapper_rationale: get(mapping, "mapper_rationale"),
        audit_trail: buildAuditTrail({
          autoApproved: false,
          judgeVerdict: get(mapping, "judge_verdict"),
          judgeConfidence,
          humanDecision: decision,
          humanNote: get(mapping, "human_note"),
          reviewedBy,
          reviewedAt,
          wasQuarantined,
          quarantineReason,
        }),
      };

      if (decision === "APPROVE") {
        finalOutput.push(record);
        humanApproved += 1;
      } else if (decision === "REJECT") {
        rejectedResults.push(record);
        humanRejected += 1;
      } else {
        pendingResults.push(record);
      }

      auditTrail.push(record);
    }

    for (const flaggedFalseNegative of card.flagged_false_negatives || []) {
      const externalControl = flaggedFalseNegative.external_control || {};
      const decision = get(flaggedFalseNegative, "human_decision");
      const record = {
        internal_control_id: internalControlId,
        internal_control: internalControl,
        external_control: externalControl,
        mapping_type: "ADDED_FALSE_NEGATIVE",
        mapper_rationale: get(flaggedFalseNegative, "judge_reason"),
        audit_trail: buildAuditTrail({
          autoApproved: false,
          judgeVerdict: "WARN",
          judgeConfidence,
          humanDecision: decision,
          humanNote: get(flaggedFalseNegative, "human_note"),
          reviewedBy,
          reviewedAt,
          wasQuarantined,
          quarantineReason,
        }),
      };

      if (decision === "ADD_TO_MAPPING") {
        finalOutput.push(record);
        falseNegativesAdded += 1;
      } else if (decision === null) {
        pendingResults.push(record);
      }

      auditTrail.push(record);
    }
  }

  return [humanApproved, humanRejected, falseNegativesAdded];
}

export function build_final_output(queueDir) {
  const queueData = load_queue(queueDir);
  const finalOutput = [];
  const rejectedResults = [];
  const pendingResults = [];
  const auditTrail = [];

  const autoApproved = convertAcceptedResults(
    getDefault(queueData, "accepted_results", []),
    finalOutput,
    auditTrail,
  );
  const [reviewHumanApproved, reviewHumanRejected, reviewFalseNegativeAdditions] =
    processReviewQueueItems(getDefault(queueData, "review_queue", []), {
      wasQuarantined: false,
      finalOutput,
      rejectedResults,
      pendingResults,
      auditTrail,
    });
  const [quarantineHumanApproved, quarantineHumanRejected, quarantineFalseNegativeAdditions] =
    processReviewQueueItems(getDefault(queueData, "quarantine_queue", []), {
      wasQuarantined: true,
      finalOutput,
      rejectedResults,
      pendingResults,
      auditTrail,
    });

  const humanApproved = reviewHumanApproved + quarantineHumanApproved;
  const humanRejected = reviewHumanRejected + quarantineHumanRejected;
  const falseNegativesAdded = reviewFalseNegativeAdditions + quarantineFalseNegativeAdditions;
  const internalIds = new Set();
  for (const record of [...finalOutput, ...rejectedResults, ...pendingResults]) {
    if (record.internal_control_id) internalIds.add(record.internal_control_id);
  }

  return {
    final_output: finalOutput,
    rejected_results: rejectedResults,
    pending_results: pendingResults,
    audit_trail: auditTrail,
    statistics: {
      total_internal_controls: internalIds.size,
      total_mappings_in_output: finalOutput.length,
      auto_approved: autoApproved,
      human_approved: humanApproved,
      human_rejected: humanRejected,
      false_negatives_added: falseNegativesAdded,
      pending: pendingResults.length,
    },
  };
}

function writeJson(filePath, payload) {
  const json = JSON.stringify(payload, null, 2).replace(/[\u007f-\uffff]/g, (character) => (
    `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`
  ));
  writeFileSync(filePath, json, "utf8");
}

export function write_final_output(finalOutput, outputDir) {
  mkdirSync(outputDir, { recursive: true });

  writeJson(join(outputDir, "final_output.json"), getDefault(finalOutput, "final_output", []));
  writeJson(join(outputDir, "rejected_results.json"), getDefault(finalOutput, "rejected_results", []));
  writeJson(join(outputDir, "audit_trail.json"), getDefault(finalOutput, "audit_trail", []));
  writeJson(join(outputDir, "statistics.json"), getDefault(finalOutput, "statistics", {}));
}

export {
  build_final_output as buildFinalOutput,
  write_final_output as writeFinalOutput,
};
