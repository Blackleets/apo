# Contributing to APO

Thanks for your interest in contributing to **APO — AI Forensics Lab for Autonomous Agents**. APO is a forensic investigation platform for AI agent executions: Cases → Evidence → Causality → Autopsy → Prevention.

## Code of conduct

This project follows the [Contributor Covenant](https://www.contributor-covenant.org/). By participating you agree to abide by its terms.

## What to work on

- **Diagnosis engine heuristics** (`packages/diagnosis-engine/src/engine.ts`) — the rule-based forensics brain.
- **Forensic UI** (`packages/dashboard/src/App.tsx`) — 8 tabs: Autopsy, Evidence Chain, Replay Lab, Causality Map, Memory Toxicology, Preventive Rules, Export, Compare.
- **i18n** (`packages/dashboard/src/i18n.ts`) — currently EN/ES; PRs for `pt`, `fr`, `de` welcome.
- **API surface** (`packages/server/src/app.ts`) — Case-oriented routes.
- **Integrations** — adapters in `packages/adapters/*` for other agent runtimes.

Look for issues labelled `good first issue` or `help wanted` if you want an entry point.

## Local setup

Requirements: **Node 22+** and `corepack` enabled.

```bash
git clone <your-fork>
cd apo
corepack pnpm install
corepack pnpm db:generate
corepack pnpm db:push
corepack pnpm dev
```

Open `http://127.0.0.1:4173`. Emit a forensic Case from another terminal:

```bash
corepack pnpm demo:agent
```

The fake-agent creates a memorable stale-memory recovery Case. Walk through the 8 tabs.

To ingest a Hermes session as a real Case:

```bash
corepack pnpm --filter @apo/hermes-connector-example emit
```

## Quality gates

Before opening a PR, run from `apo/`:

```bash
corepack pnpm build   # 8 packages compile cleanly
corepack pnpm test    # 18+ real tests
corepack pnpm lint    # eslint --max-warnings=0
```

CI runs the same commands on every push and PR.

## Project layout

```
apo/
├─ packages/
│  ├─ shared/             # Zod schemas, secret redaction
│  ├─ sdk-js/             # TypeScript client
│  ├─ server/             # Fastify + Prisma + SQLite API
│  ├─ dashboard/          # React + Vite AI Forensics UI
│  ├─ diagnosis-engine/   # Rule-based forensics engine
│  └─ adapters/hermes/    # Hermes → APO mapping
├─ examples/
│  ├─ fake-agent/         # Memorable stale-memory recovery demo
│  └─ hermes-connector/   # Executable Hermes ingest example
├─ docs/                  # Optional long-form docs
└─ README.md
```

## Pull request guidelines

1. **One concern per PR.** If you are fixing a bug and refactoring, split into two PRs.
2. **Add tests** for any change to the diagnosis engine or the API.
3. **Update README** if the surface area changes.
4. **Use conventional commits** (`feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`).
5. **CI must pass** — build, tests, lint.
6. **Be kind.** Forensic code is read more than written.

## Filing issues

Use the issue templates. For security issues, see `SECURITY.md` — do not open a public issue.

## Commit sign-off

By submitting a patch you agree to the project license (MIT) and to the
Developer Certificate of Origin (DCO) at <https://developercertificate.org/>.

```
Signed-off-by: Your Name <you@example.com>
```

Add the `Signed-off-by` line to your commit messages.
