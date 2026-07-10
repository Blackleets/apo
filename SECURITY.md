# Security

APO is a forensic platform that ingests autonomous agent executions. It is designed to **reduce** operational risk, not introduce it. If you find a security issue, please report it privately.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x (current) | ✅ |
| < 0.1 | ❌ |

## Reporting a vulnerability

**Do not open a public issue.**

Email `security@apo.local` (or the maintainer address in `package.json`) with:

- a short description of the vulnerability,
- reproduction steps,
- the affected component (`@apo/server`, `@apo/dashboard`, `@apo/diagnosis-engine`, …),
- the impact you observed.

You should receive an acknowledgement within 72 hours. A fix or mitigation
will be shipped before the disclosure becomes public.

## What APO already does to stay safe

- API keys are stored as **SHA-256 hashes** (`packages/server/src/security.ts`).
- Payloads and metadata are redacted for common secrets before persistence (`packages/shared/src/redaction.ts`).
- Writes require `x-api-key`; local anonymous reads are off by default in production.
- No private chain-of-thought is stored; only `reasoning_summary` is preserved.
- The optional diagnosis LLM is **bring-your-own-key** — APO never calls paid inference with operator funds.

## Threat model

APO is designed for **trusted local single-tenant use**. It is not yet a multi-tenant SaaS. If you deploy it on a public network, put it behind an authenticating reverse proxy and rotate `APO_BOOTSTRAP_API_KEY`.
