# Common Control Framework Mapper

CCF Mapper automates compliance control mapping from internal controls to external framework safeguards. It runs an LLM mapping stage, optionally judges results, routes uncertain results to a human reviewer, and writes auditable final outputs.

## Requirements

- Node.js 20 or newer
- Ollama running locally or an Ollama-compatible hosted endpoint
- A model available to that endpoint
- A PageIndex API key only for PageIndex indexing/extraction commands

## Install

```bash
npm ci
cp .env.example .env
```

Set `LLM_MODEL` in `.env`. For a local Ollama installation, set `OLLAMA_BASE_URL=http://localhost:11434/v1`. For hosted Ollama, set the compatible API URL and `OLLAMA_API_KEY` as required by the provider.

Example:

```env
LLM_PROVIDER=ollama
LLM_MODEL=llama3.1:8b
LLM_TEMPERATURE=0.0
OLLAMA_BASE_URL=http://localhost:11434/v1
OLLAMA_API_KEY=
PAGEINDEX_API_KEY=
```

## Run the pipeline

Mapping only:

```bash
npm start
```

Mapping followed by the LLM judge:

```bash
npm start -- --run-judge
```

Mapping, judging, and an interactive review session:

```bash
npm start -- --run-judge --run-review --reviewer-name "Your Name"
```

Build final outputs from an existing completed review queue:

```bash
npm start -- --build-final
```

Limit a run for a quick evaluation:

```bash
npm start -- --run-judge --max-controls 50
```

Each control's mapping and judge result is stored separately so interrupted runs can resume. Existing result files are skipped.

## External control extraction

The mapping pipeline reads the checked-in internal controls and the cached CIS safeguard catalog:

- `data/input/internal_controls/adobe_internal_controls.json`
- `data/cache/extracted_controls/CIS_controls_pi.json`

To extract controls from a local document tree using Ollama:

```bash
npm run extract:llama
```

Set `ACTIVE_FRAMEWORK=CIS` to select CIS; the default is `ISO27001`.

To extract controls from a document already indexed by PageIndex:

```bash
npm run extract:pageindex
```

The indexing command uploads the configured source PDF to PageIndex and writes the resulting document tree:

```bash
npm run pageindex:index
```

These PageIndex commands require `PAGEINDEX_API_KEY`. They make external API calls and may incur provider charges.

## Review and output files

- `src/mapping/results/`: per-control mapping results
- `output/judge_results/`: judge verdicts
- `output/review_queue/`: resumable human-review queues and decisions
- `output/final_output/`: approved mappings, rejected results, audit trail, and statistics
- `benchmark_results.csv`: benchmark detail produced by the benchmark command

The review queue and final output are JSON files. Their existing fields and verdict meanings are retained: `APPROVED`, `APPROVED_WITH_WARNINGS`, and `QUARANTINED`; `WARN` mappings remain included for reviewer confirmation.

## Benchmark and tests

Run the CIS benchmark against generated mappings:

```bash
npm run benchmark
```

Run the automated test suite:

```bash
npm test
```

The benchmark uses `output/expected_output/CIS_expected_mapping.csv` and compares raw results and judge-adjusted results.
