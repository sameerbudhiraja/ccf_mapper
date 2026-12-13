import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { load_queue, save_queue } from "./queue_writer.js";

class SessionExit extends Error {}

function get(object, key) {
  return Object.hasOwn(object, key) ? object[key] : null;
}

function safeGet(control, ...keys) {
  for (const key of keys) {
    if (Object.hasOwn(control, key)) {
      return control[key];
    }
  }
  return null;
}

function pythonString(value) {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (Array.isArray(value)) return `[${value.map(pythonRepr).join(", ")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value).map(([key, item]) => `${pythonRepr(key)}: ${pythonRepr(item)}`).join(", ")}}`;
  }
  return String(value);
}

function pythonRepr(value) {
  if (typeof value === "string") {
    const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
    return `${quote}${value
      .replaceAll("\\", "\\\\")
      .replaceAll("\n", "\\n")
      .replaceAll("\r", "\\r")
      .replaceAll("\t", "\\t")
      .replaceAll(quote, `\\${quote}`)}${quote}`;
  }
  return pythonString(value);
}

function printLine(value = "") {
  stdout.write(`${value}\n`);
}

function safeUpper(value) {
  return pythonString(value).toUpperCase();
}

async function promptChoice(prompt, allowed, readline) {
  while (true) {
    stdout.write(prompt);
    const value = (await readline.question("")).trim();
    if (value.toLowerCase() === "exit") {
      throw new SessionExit();
    }

    const upperValue = value.toUpperCase();
    if (allowed.has(upperValue)) {
      return upperValue;
    }

    printLine(`Invalid input. Expected one of: ${[...allowed].sort().join(", ")}`);
  }
}

async function promptOptionalNote(readline) {
  stdout.write("Add a note? (press Enter to skip): ");
  const note = (await readline.question("")).trim();
  if (note.toLowerCase() === "exit") {
    throw new SessionExit();
  }
  return note || null;
}

function printInternalControl(internalControl) {
  printLine("INTERNAL CONTROL (full details):");
  for (const [key, value] of Object.entries(internalControl)) {
    printLine(`  ${key}: ${pythonString(value)}`);
  }
}

function renderMapping(mapping, index, total) {
  const externalControl = mapping.external_control || {};
  const externalId = safeGet(externalControl, "safeguard_id", "external_id", "id");
  const externalTitle = safeGet(externalControl, "safeguard_title", "external_title", "title");
  const externalDescription = safeGet(externalControl, "safeguard_description", "external_description", "description");

  printLine("────────────────────────────");
  printLine(`Mapping [${index} of ${total}]`);
  printLine(`External Control ID    : ${pythonString(externalId)}`);
  printLine(`External Control Title : ${pythonString(externalTitle)}`);
  printLine(`External Description   : ${pythonString(externalDescription)}`);
  printLine(`Mapping Type           : ${pythonString(get(mapping, "mapping_type"))}`);
  printLine(`Mapper Rationale       : ${pythonString(get(mapping, "mapper_rationale"))}`);
  printLine(`Judge Verdict          : ${pythonString(get(mapping, "judge_verdict"))}`);
  printLine(`Rationale Rating       : ${pythonString(get(mapping, "judge_rationale_rating"))}`);

  const ruleViolations = mapping.judge_rule_violations || [];
  printLine(`Rule Violations        : ${ruleViolations.length ? pythonString(ruleViolations) : "None"}`);
  printLine(`Judge Note             : ${pythonString(get(mapping, "judge_note"))}`);
  printLine("────────────────────────────");
}

function renderFalseNegative(flaggedItem) {
  const externalControl = flaggedItem.external_control || {};
  const externalId = safeGet(externalControl, "safeguard_id", "external_id", "id");
  const externalTitle = safeGet(externalControl, "safeguard_title", "external_title", "title");
  const externalDescription = safeGet(externalControl, "safeguard_description", "external_description", "description");

  printLine("────────────────────────────");
  printLine("⚠ Flagged False Negative");
  printLine(`External Control ID    : ${pythonString(externalId)}`);
  printLine(`External Control Title : ${pythonString(externalTitle)}`);
  printLine(`Full Description       : ${pythonString(externalDescription)}`);
  printLine(`Judge Reason           : ${pythonString(get(flaggedItem, "judge_reason"))}`);
  printLine("────────────────────────────");
}

function isoformatUtc(date = new Date()) {
  const value = date.toISOString();
  const withoutMilliseconds = value.replace(".000Z", "");
  return withoutMilliseconds.replace(/\.(\d{3})Z$/, (_, milliseconds) => `.${milliseconds}000+00:00`).replace(/Z$/, "+00:00");
}

async function processQueue(queueData, queueName, reviewerName, queueDir, readline) {
  const queue = queueData[queueName] || [];

  for (const card of queue) {
    if (card.review_completed) continue;

    const internalControl = card.internal_control || {};
    const controlId = safeGet(internalControl, "CCF ID", "internal_control_id", "id");
    const isQuarantined = queueName === "quarantine_queue";

    printLine("─────────────────────────────────────────");
    printLine(`[${isQuarantined ? "QUARANTINED" : "WARNING"}] — Control ${pythonString(controlId)}`);
    printLine(`Judge confidence : ${pythonString(get(card, "judge_confidence"))}`);
    printLine("─────────────────────────────────────────");
    if (isQuarantined) {
      printLine(`⛔ QUARANTINE REASON : ${safeUpper(get(card, "quarantine_reason"))}`);
      printLine(`💡 RECOVERY HINT    : ${safeUpper(get(card, "recovery_hint"))}`);
    }

    printInternalControl(internalControl);
    printLine("Judge Summary:");
    printLine(pythonString(get(card, "judge_overall_summary")));

    const mappings = card.mappings_for_review || [];
    for (let index = 0; index < mappings.length; index += 1) {
      const mapping = mappings[index];
      renderMapping(mapping, index + 1, mappings.length);
      printLine("Decision for this mapping:");
      printLine("  [A] Approve   [R] Reject   [S] Skip (decide later)");
      const decision = await promptChoice("> ", new Set(["A", "R", "S"]), readline);
      mapping.human_decision = { A: "APPROVE", R: "REJECT", S: null }[decision];
      mapping.human_note = await promptOptionalNote(readline);
      save_queue(queueData, queueDir);
    }

    for (const flaggedItem of card.flagged_false_negatives || []) {
      renderFalseNegative(flaggedItem);
      printLine("Decision:");
      printLine("  [A] Add to mapping   [D] Dismiss   [S] Skip");
      const decision = await promptChoice("> ", new Set(["A", "D", "S"]), readline);
      flaggedItem.human_decision = { A: "ADD_TO_MAPPING", D: "DISMISS", S: null }[decision];
      flaggedItem.human_note = await promptOptionalNote(readline);
      save_queue(queueData, queueDir);
    }

    const markComplete = await promptChoice("Mark this control review as complete? [Y/N]: ", new Set(["Y", "N"]), readline);
    if (markComplete === "Y") {
      card.review_completed = true;
      card.reviewed_by = reviewerName;
      card.reviewed_at = isoformatUtc();
    }
    save_queue(queueData, queueDir);
  }
}

function calculateSessionSummary(queueData) {
  let approvedMappings = 0;
  let rejectedMappings = 0;
  let falseNegativesAdded = 0;
  let reviewsCompleted = 0;
  let reviewsPending = 0;

  for (const queueName of ["quarantine_queue", "review_queue"]) {
    for (const card of queueData[queueName] || []) {
      if (card.review_completed) reviewsCompleted += 1;
      else reviewsPending += 1;

      for (const mapping of card.mappings_for_review || []) {
        if (mapping.human_decision === "APPROVE") approvedMappings += 1;
        else if (mapping.human_decision === "REJECT") rejectedMappings += 1;
      }

      for (const item of card.flagged_false_negatives || []) {
        if (item.human_decision === "ADD_TO_MAPPING") falseNegativesAdded += 1;
      }
    }
  }

  return {
    approved_mappings: approvedMappings,
    rejected_mappings: rejectedMappings,
    false_negatives_added: falseNegativesAdded,
    reviews_completed: reviewsCompleted,
    reviews_pending: reviewsPending,
  };
}

export async function run_review_session(queueDir, reviewerName) {
  const queueData = load_queue(queueDir);
  const quarantineQueue = queueData.quarantine_queue || [];
  const reviewQueue = queueData.review_queue || [];
  const pendingQuarantined = quarantineQueue.filter((card) => !card.review_completed).length;
  const pendingReview = reviewQueue.filter((card) => !card.review_completed).length;
  const totalPending = pendingQuarantined + pendingReview;

  printLine("═══════════════════════════════════════════");
  printLine("COMPLIANCE MAPPING REVIEW SESSION");
  printLine(`Reviewer : ${reviewerName}`);
  printLine(`Pending  : ${totalPending} controls to review`);
  printLine("═══════════════════════════════════════════");
  printLine(`⛔ Quarantined pending first: ${pendingQuarantined}`);

  const readline = createInterface({ input: stdin, crlfDelay: Infinity });
  const lines = readline[Symbol.asyncIterator]();
  const inputReader = {
    async question() {
      const { value, done } = await lines.next();
      if (done) throw new Error("EOF when reading a line");
      return value;
    },
  };
  try {
    await processQueue(queueData, "quarantine_queue", reviewerName, queueDir, inputReader);
    await processQueue(queueData, "review_queue", reviewerName, queueDir, inputReader);
  } catch (error) {
    if (!(error instanceof SessionExit)) throw error;
    printLine("Review session interrupted by user request (exit).");
  } finally {
    readline.close();
  }

  const sessionSummary = calculateSessionSummary(queueData);
  printLine("═══════════════════════════════════════════");
  printLine("SESSION COMPLETE");
  printLine(`Approved mappings       : ${sessionSummary.approved_mappings}`);
  printLine(`Rejected mappings       : ${sessionSummary.rejected_mappings}`);
  printLine(`False negatives added   : ${sessionSummary.false_negatives_added}`);
  printLine(`Reviews completed       : ${sessionSummary.reviews_completed}`);
  printLine(`Reviews still pending   : ${sessionSummary.reviews_pending}`);
  printLine("═══════════════════════════════════════════");

  save_queue(queueData, queueDir);
}

export { run_review_session as runReviewSession };
