# benchmark.py
import csv
import glob
import json
import os
from pathlib import Path


EXPECTED_CSV = "output/expected_output/CIS_expected_mapping.csv"
MAPPING_DIR = "src/mapping/results"
JUDGE_DIR = "output/judge_results"
OUTPUT_CSV = "benchmark_results.csv"
ACCEPTABLE_RECALL = 0.80


def parse_reference(value):
    if not value:
        return set()

    return {
        item.strip()
        for item in value.replace("\n", ",").replace(";", ",").split(",")
        if item.strip()
    }


def load_expected(path):
    expected = {}

    with open(path, newline="", encoding="utf-8") as file:
        for row in csv.DictReader(file):
            control_id = row["CCF ID"].strip()
            expected[control_id] = parse_reference(row["CIS ref"])

    return expected


def load_raw_prediction(control_id):
    path = Path(MAPPING_DIR) / f"{control_id}.json"

    if not path.exists():
        return set()

    with open(path, encoding="utf-8") as file:
        data = json.load(file)

    return {
        mapping["safeguard_id"]
        for mapping in data.get("mappings", [])
        if mapping.get("safeguard_id")
    }


def load_judge_prediction(control_id):
    """Apply judge KEEP/WARN/REJECT decisions, plus flagged false negatives."""
    predicted = load_raw_prediction(control_id)
    judge_path = Path(JUDGE_DIR) / f"{control_id}_judge.json"

    if not judge_path.exists():
        return predicted

    with open(judge_path, encoding="utf-8") as file:
        judge = json.load(file)

    for verdict in judge.get("per_mapping_verdicts", []):
        external_id = verdict.get("external_id")
        if external_id and verdict.get("verdict") == "REJECT":
            predicted.discard(external_id)

    for false_negative in judge.get("false_negatives", []):
        external_id = false_negative.get("external_id")
        if external_id:
            predicted.add(external_id)

    return predicted


def scores(expected, predicted):
    tp = len(expected & predicted)
    fp = len(predicted - expected)
    fn = len(expected - predicted)

    precision = tp / (tp + fp) if tp + fp else 1.0
    recall = tp / (tp + fn) if tp + fn else 1.0
    f1 = (
        2 * precision * recall / (precision + recall)
        if precision + recall
        else 0.0
    )

    exact = expected == predicted
    acceptable = recall >= ACCEPTABLE_RECALL

    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "exact": exact,
        "acceptable": acceptable,
    }


def summarize(rows):
    tp = sum(row["tp"] for row in rows)
    fp = sum(row["fp"] for row in rows)
    fn = sum(row["fn"] for row in rows)

    precision = tp / (tp + fp) if tp + fp else 1.0
    recall = tp / (tp + fn) if tp + fn else 1.0
    f1 = (
        2 * precision * recall / (precision + recall)
        if precision + recall
        else 0.0
    )

    macro_precision = sum(row["precision"] for row in rows) / len(rows)
    macro_recall = sum(row["recall"] for row in rows) / len(rows)
    macro_f1 = sum(row["f1"] for row in rows) / len(rows)

    return {
        "micro_precision": precision,
        "micro_recall": recall,
        "micro_f1": f1,
        "macro_precision": macro_precision,
        "macro_recall": macro_recall,
        "macro_f1": macro_f1,
        "exact_match": sum(row["exact"] for row in rows) / len(rows),
        "acceptable_coverage": sum(row["acceptable"] for row in rows) / len(rows),
    }


def run(stage):
    expected_by_control = load_expected(EXPECTED_CSV)
    rows = []

    for control_id, expected in expected_by_control.items():
        if stage == "judge":
            predicted = load_judge_prediction(control_id)
        else:
            predicted = load_raw_prediction(control_id)

        # Only controls with generated results are benchmarked.
        result_path = Path(MAPPING_DIR) / f"{control_id}.json"
        if not result_path.exists():
            continue

        metrics = scores(expected, predicted)
        rows.append({
            "control_id": control_id,
            "expected": ";".join(sorted(expected)),
            "predicted": ";".join(sorted(predicted)),
            **metrics,
        })

    if not rows:
        raise RuntimeError("No benchmark rows found.")

    aggregate = summarize(rows)

    print(f"\n{stage.upper()} BENCHMARK")
    print("=" * 40)
    for name, value in aggregate.items():
        print(f"{name:20}: {value:.2%}")

    with open(OUTPUT_CSV, "w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows(rows)

    print(f"\nPer-control results: {OUTPUT_CSV}")


if __name__ == "__main__":
    run("raw")
    run("judge")