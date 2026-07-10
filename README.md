# APO — AI Forensics Lab for Autonomous Agents

> `Cases → Evidence → Causality → Autopsy → Prevention`

![Status](https://img.shields.io/badge/status-MVP-success)
![License](https://img.shields.io/badge/license-MIT-blue)
![Node](https://img.shields.io/badge/node-%E2%89%A522-339933)
![pnpm](https://img.shields.io/badge/pnpm-9-orange)

APO is not another observability dashboard. APO turns every autonomous agent execution into a forensic investigation: **what happened, why it happened, what evidence proves it, and what preventive rule stops it next time.**

## Why APO exists

LangSmith, Langfuse and Datadog are valuable for traces, metrics, logs, spans, evaluations and monitoring. APO occupies a different category: **AI Forensics**. It produces, for every agent execution, a forensic Case that an SRE, security engineer or AI engineer can actually investigate.

| Old observability word | APO AI Forensics word |
| --- | --- |
| Run | Case |
| Events | Evidence |
| Timeline | Replay Laboratory |
| Diagnosis | AI Autopsy |
| Graph | Causality Map |
| Memory issues | Memory Toxicology |
| Suggestions | Preventive Rules |
| Metrics | Risk / Trust Signals |

## What APO includes

- `@apo/shared` — standard evidence schemas, AI Autopsy schema, secret redaction.
- `@apo/sdk-js` — TypeScript client to create Cases and emit evidence.
- `@apo/server` — local collector API with Fastify + Prisma + SQLite.
- `@apo/dashboard` — React/Vite AI Forensics UI.
- `@apo/diagnosis-engine` — rule-based forensics engine; optional OpenAI-compatible enrichment.
- `@apo/hermes-adapter` — Hermes → APO mapping (`mapHermesRun` / `mapHermesEvents`).
- `@apo/fake-agent` — forensic demo that creates a memorable stale-memory recovery Case.
- `@apo/hermes-connector` — executable example that ingests a Hermes session as an APO Case.

## AI Forensics UI (8 tabs)

1. **Autopsy** — executive summary, root cause, verdict, fatal decision, first anomaly, contributing factors, expensive tools, execution efficiency.
2. **Evidence Chain** — the causal pieces that actually explain the outcome, each with a causal weight.
3. **Replay Lab** — step-by-step reconstruction of what the agent knew at each moment, with play/pause/prev/next/reset.
4. **Causality Map** — nodes grouped by forensic stage (Memory → Decision → Tool → Error → Outcome) with a color legend.
5. **Memory Toxicology** — stale, contradictory, unused or overweighted memories that contaminated the Case.
6. **Preventive Rules** — operational IF/THEN rules that would have stopped the failure, copyable for CI/runtime.
7. **Export** — JSON export, legacy export, **Copy as Markdown** (clipboard + toast).
8. **Snapshot Compare** — pick a second Case and APO produces a side-by-side diff of Trust, Risk, Confidence, Events, Tools, Memory reads, Errors, Cost, Tokens, Preventive rules, Memory findings, plus a shared/added/removed evidence breakdown.

Sidebar features:
- Search by case id / agent / source / summary.
- Filter by status (all / failed / running / completed / warning).
- Prev/Next case navigation with `N of M` counter.
- EN/ES language toggle (persisted in `localStorage['apo.locale']`, auto-detected from `navigator.language`).
- Actionable offline state when the API is unreachable.

## Diagnosis engine heuristics

APO's rules engine detects, in order:
- **Stale memory contamination** (memory.read with staleness=stale or influence=negative preceding a decision).
- **Weak decision warrant** (decisions without parent_event_id or with confidence < 0.65).
- **Tool loops** (same tool called 3+ times) and **repeated tool outputs** (same result_preview).
- **Destructive actions without validation** (deploy/delete/trade/etc. without dry_run/validate/credential_check).
- **Useless read-only tools** (search/clone/fetch/etc. not referenced by any decision).
- **Unvalidated high-impact decisions** (deploy/delete/trade in payload without prior validation).
- **Expensive tools** (top 3 by `cost_usd`).
- **Low efficiency** (wasted_ratio of repeated+useless+unused vs total events).
- **Cost spike** (`total_cost > 0.1`).
- **Recovery after failure** (decisive mitigation that improves the final verdict).
- **Memory Toxicology**: stale / unused / irrelevant / contradictory / overweighted.
- **Wasted steps**: events that consumed tokens without producing value.

Outputs a `SnapshotComparison` with verdict, 12 metrics with deltas, and a verdict semantic:
- A wins: green.
- B wins: cyan.
- tie / mixed: neutral.

## Local URLs

| Surface | URL |
| --- | --- |
| API health | `http://127.0.0.1:4000/health` |
| Dashboard | `http://127.0.0.1:4173` |
| Cases list | `http://127.0.0.1:4000/v1/runs` |
| Case export | `http://127.0.0.1:4000/v1/cases/{id}/export` |

## API surface

Legacy run routes remain available:
```text
GET    /v1/runs
POST   /v1/runs
POST   /v1/events/batch
GET    /v1/runs/:runId
GET    /v1/runs/:runId/events
GET    /v1/runs/:runId/graph
GET    /v1/runs/:runId/diagnosis
POST   /v1/runs/:runId/diagnosis
GET    /v1/runs/:runId/autopsy
GET    /v1/runs/:runId/export
```

Case-oriented routes:
```text
GET    /v1/cases/:caseId/autopsy
GET    /v1/cases/:caseId/export
```

Forensics export shape:
```json
{
  "case": {},
  "evidence": [],
  "autopsy": {},
  "preventive_rules": [],
  "generated_at": ""
}
```

## Requirements

- Node 22+
- `corepack` enabled

## Environment

```bash
cp .env.example .env
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `APO_PORT` | `4000` | API port |
| `APO_HOST` | `127.0.0.1` | API host |
| `APO_DATABASE_URL` | `file:./dev.db` | SQLite path |
| `APO_BOOTSTRAP_API_KEY` | `apo-dev-key` | API key for ingest/POSTs |
| `APO_ALLOW_ANON_READS` | `true` | Allow GET without key |
| `APO_DIAGNOSIS_BASE_URL` | empty | OpenAI-compatible base URL |
| `APO_DIAGNOSIS_MODEL` | empty | Model name |
| `APO_DIAGNOSIS_API_KEY` | empty | Model credential |

Empty diagnosis LLM variables → APO runs fully local with rule-based AI Forensics.

## Quick start

From `apo/`:

```bash
npm run install:all   # pnpm install across workspaces
npm run db:generate   # generate Prisma client
npm run db:push       # create SQLite schema
npm run dev           # start API + dashboard (concurrently)
```

Then in another terminal:

```bash
npm run demo:agent    # emit a forensic fake-agent Case
```

Open `http://127.0.0.1:4173`, click the case in the sidebar and walk through the 8 tabs.

## Hermes integration

```bash
corepack pnpm --filter @apo/hermes-connector-example emit
```

That command ingests a sample Hermes session (`mapHermesRun` + `mapHermesEvents`) into APO as a real Case. Replace the literal `session` in `examples/hermes-connector/src/index.ts` with your own Hermes snapshot and run from any post-session hook.

## SDK example

```ts
import { ApoClient } from '@apo/sdk-js';

const client = new ApoClient({
  baseUrl: 'http://127.0.0.1:4000',
  credential: 'apo-dev-key',
  agentId: 'my-agent',
  agentName: 'My Agent',
  source: 'custom-agent'
});

const run = await client.startRun({
  id: 'case-123',
  metadata: { objective: 'test AI Forensics ingest' }
});

await client.sendEvents([
  client.event({
    run_id: run.id,
    event_type: 'decision.made',
    status: 'completed',
    payload: {
      selected_option: 'call_weather_tool',
      rejected_options: [],
      based_on_event_ids: [],
      confidence: 0.7
    },
    reasoning_summary: 'The agent decides to call the weather tool.'
  })
]);
```

## Quality gates

From `apo/`:

```bash
npm run build   # 8 packages compile cleanly
npm run test    # 20+ real tests pass
npm run lint    # eslint --max-warnings=0 everywhere
```

Current coverage:
- `@apo/shared` — secret redaction
- `@apo/sdk-js` — client defaults
- `@apo/diagnosis-engine` — stale memory, weak decisions, tool loops, useless reads, unvalidated high-impact, expensive tools, efficiency
- `@apo/adapters/hermes` — Hermes → APO mapping
- `@apo/server` — health, batch ingest E2E, Case export E2E
- `@apo/dashboard` — Autopsy tabs, Markdown export, Compare snapshot, API offline state
- `@apo/fake-agent` — emitter

## Safety

- No private chain-of-thought is stored; only `reasoning_summary` is preserved.
- Payloads and metadata are redacted for common secrets/tokens before persistence.
- Writes require `x-api-key`; local anonymous reads are enabled by default.

## Roadmap (conceived, not built)

See [`CHANGELOG.md`](./CHANGELOG.md) for the current release notes.

- Trends dashboard (Trust/Risk history per agent).
- API i18n (diagnosis payload in EN/ES).
- Replay branching ("what if the decision had been different?").
- Alerting (Slack/PagerDuty when risk > threshold).
- Per-agent API keys and multi-tenant RBAC.

## Contributing

See [`CONTRIBUTING.md`](./CONTRIBUTING.md), [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) and [`SECURITY.md`](./SECURITY.md).
