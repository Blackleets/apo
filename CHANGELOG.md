# Changelog

All notable changes to APO are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/).

## [0.1.0] — 2026-07-10

### Added

- **AI Forensics Lab dashboard** with 8 investigation tabs:
  - Autopsy (executive summary, root cause, expensive tools, execution efficiency)
  - Evidence Chain (causal pieces with weight)
  - Replay Lab (step-by-step reconstruction with play/pause/prev/next/reset)
  - Causality Map (nodes grouped by forensic stage with color legend)
  - Memory Toxicology (stale/unused/overweighted memory reads)
  - Preventive Rules (operational IF/THEN rules with severity)
  - Export (JSON, legacy JSON, **Copy as Markdown** with toast)
  - **Snapshot Compare** (side-by-side diff of 12 metrics with verdict)
- **Sidebar** features:
  - Search by case id / agent / source / summary
  - Filter by status (all / failed / running / completed / warning)
  - **Prev/Next case navigation** with `N of M` counter
  - **EN/ES language toggle** persisted in `localStorage['apo.locale']`, auto-detected
  - Actionable offline state when the API is unreachable
- **Diagnosis engine** with 11 heuristics:
  - Stale memory contamination
  - Weak decision warrant
  - Tool loops and repeated tool outputs
  - Destructive actions without validation
  - Useless read-only tools
  - Unvalidated high-impact decisions
  - Expensive tools
  - Low execution efficiency
  - Cost spike
  - Recovery after failure
  - Memory Toxicology
- **API forense** with legacy run routes + new Case-oriented routes (`/v1/cases/:id/autopsy`, `/v1/cases/:id/export`)
- **Hermes connector** example: ingests a Hermes session as an APO Case
- **Snapshot comparison** engine with 12 metrics, verdict, and evidence chain diff
- **18+ real tests** across 8 packages
- **CI** ready: build, test, lint all pass

### Safety

- API keys stored as SHA-256 hashes
- Payloads and metadata redacted for common secrets before persistence
- No private chain-of-thought stored; only `reasoning_summary` preserved
- Optional diagnosis LLM is **bring-your-own-key** (no operator funds used)

[0.1.0]: https://github.com/<owner>/apo/releases/tag/v0.1.0
