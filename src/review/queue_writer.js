import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function writeJson(filePath, payload) {
  const json = JSON.stringify(payload, null, 2).replace(/[\u007f-\uffff]/g, (character) => (
    `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`
  ));
  writeFileSync(filePath, json, "utf8");
}

function getDefault(object, key, fallback) {
  return Object.hasOwn(object, key) ? object[key] : fallback;
}

export function save_queue(queueData, outputDir) {
  mkdirSync(outputDir, { recursive: true });

  const files = {
    "review_queue.json": getDefault(queueData, "review_queue", []),
    "quarantine_queue.json": getDefault(queueData, "quarantine_queue", []),
    "accepted_results.json": getDefault(queueData, "accepted_results", []),
    "queue_summary.json": getDefault(queueData, "summary", {}),
  };

  for (const [filename, payload] of Object.entries(files)) {
    writeJson(join(outputDir, filename), payload);
  }
}

function readJson(filePath, fallback) {
  if (!existsSync(filePath)) {
    return fallback;
  }
  return JSON.parse(readFileSync(filePath, "utf8"));
}

export function load_queue(outputDir) {
  return {
    accepted_results: readJson(join(outputDir, "accepted_results.json"), []),
    review_queue: readJson(join(outputDir, "review_queue.json"), []),
    quarantine_queue: readJson(join(outputDir, "quarantine_queue.json"), []),
    summary: readJson(join(outputDir, "queue_summary.json"), {}),
  };
}

export { save_queue as saveQueue, load_queue as loadQueue };
