<div align="center">

# 🐝 HIVE Code Audit

**AI-assisted source-code security auditing with automated fixes delivered as pull requests.**

[![CI](https://github.com/Hive-Sec/Code_Audit/actions/workflows/ci.yml/badge.svg)](https://github.com/Hive-Sec/Code_Audit/actions/workflows/ci.yml)
[![Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/language-TypeScript-3178c6?logo=typescript)](https://www.typescriptlang.org)
[![PostgreSQL](https://img.shields.io/badge/database-PostgreSQL-4169e1?logo=postgresql)](https://www.postgresql.org)
[![status](https://img.shields.io/badge/status-pre--release-orange)](#project-status)

</div>

---

HIVE Code Audit audits the security of GitHub repositories in three steps: a
**deterministic scan** for known issues, an **AI review** of the critical
findings, and an **automated fix** delivered on a security branch as a pull
request — open only after human approval.

> **Heuristic coverage, not certification.** The rule set references OWASP Top 10
> Web 2025, the OWASP API Security Top 10 2023, ASVS 5.0.0 and the OWASP Cheat
> Sheets to explain *what* each rule looks for. This signals heuristic coverage;
> it is not a claim of certification or full compliance.

## How it works

Every job runs through a five-stage pipeline. Each stage has its own network
scope and credential, so a compromise in one stage cannot reach the next.

```mermaid
flowchart LR
    A["FETCH<br/><i>GitHub network</i>"] --> B["SCAN<br/><i>no network</i>"]
    B --> C["ANALYZE<br/><i>inference proxy only</i>"]
    C --> D["PUBLISH<br/><i>back to VPS A</i>"]
    D --> E["CLEANUP<br/><i>discard with receipt</i>"]
```

1. **FETCH** — clone the target repository with a read-only token.
2. **SCAN** — deterministic scanners run offline (gitleaks, Semgrep, Trivy,
   OSV-Scanner).
3. **ANALYZE** — a sandboxed AI agent reviews the findings. The agent has **no
   shell, no network and no write access** to the client repository: only
   read tools (`read`, `grep`, `find`, `ls`) and the scanner extension, with a
   `tool_call` hook blocking everything else.
4. **PUBLISH** — results travel back to the API; fixes become security branches
   and pull requests.
5. **CLEANUP** — the clone and sandbox are destroyed and a cryptographic discard
   receipt proves it (zero retention).

## Features

- **Deterministic scanning** — gitleaks (secrets), Semgrep with HIVE's own rules
  mapped to OWASP/ASVS, Trivy and OSV-Scanner (offline vulnerability databases).
- **AI review** — findings are triaged and analyzed in an isolated sandbox.
- **Automated fixes as PRs** — remediation is proposed on a security branch and
  opened as a pull request, gated by human approval.
- **Multi-tenant isolation** — PostgreSQL row-level security per tenant, with a
  `TenantTx` wrapper that every query must pass through.
- **Append-only audit trail** — every action is a hash-chained row; the ledger
  and audit events cannot be updated or deleted.
- **Credit metering and cost gates** — token/time usage is measured per job and
  jobs cannot start unfunded.
- **Operational safety** — operator sessions, platform kill switch, break-glass
  approval, and secret masking before anything is persisted.

## Architecture

Two hosts, split by trust boundary:

```mermaid
flowchart LR
    subgraph VPSA["VPS A — API & data"]
        API["NestJS API"]
        DB[("PostgreSQL<br/>(RLS)")]
        UI["Console<br/>(React)"]
        API --- DB
        API --- UI
    end
    subgraph VPSB["VPS B — Runner<br/>(no network sandbox)"]
        RT["Runtime<br/>(gRPC)"]
        SCAN["Scanners"]
        AGENT["AI review agent"]
        RT --- SCAN
        SCAN --- AGENT
    end
    GH[("GitHub")] --- API
    API <-- "gRPC + mTLS" --> RT
```

- **VPS A** runs the API (NestJS on Bun), PostgreSQL, identity, billing and the
  PR publisher.
- **VPS B** runs the review engine (Pi upstream + the `hive-scanners` extension)
  and the staged job runner. The API↔runner transport is gRPC over HTTP/2 with
  mutual TLS — no JSON at this boundary.

## Tech stack

| Layer | Choice |
|---|---|
| API | [NestJS](https://nestjs.com) on [Bun](https://bun.sh) |
| Database | PostgreSQL with row-level security, accessed via [Kysely](https://kysely.dev) |
| Review engine | Pi (pinned version) + `hive-scanners` extension + audit skills |
| Scanners | gitleaks, Semgrep (HIVE rules), Trivy, OSV-Scanner |
| Transport | gRPC / mTLS (protobuf contract in `proto/runtime/v1`) |
| Console | React + Vite + TypeScript |
| Infra | Terraform (Hetzner, 2 VPS) + nftables hardening |
| CI | GitHub Actions + Bun |

## Project structure

```
.
├── apps/console/      # Internal operator console (React/Vite)
├── db/migrations/     # PostgreSQL migrations (up/down pairs)
├── docs/
│   ├── decisoes/      # Architecture Decision Records (D-07, D-19–D-24)
│   ├── requisitos/    # Technical specification and requirements
│   └── uml/           # PlantUML diagrams (component, deployment, sequence…)
├── examples/
│   └── vps-hetzner/   # Unmaintained reference: former 2-VPS deploy (Terraform + nftables), replaced by D-26
├── leia aqui/         # PRD and ERD (physical data model)
├── proto/runtime/v1/  # gRPC contract between API and runner
├── scan/              # Secret-masking helper (gitleaks check)
├── skills/            # Audit skills (hive-review, hive-fix, hive-vuln-*, …)
├── src/
│   ├── app/           # NestJS API (jobs, credits, findings, webhooks…)
│   ├── hive-scanners/ # Pi extension: read-only scanner tools
│   ├── pi-runner/     # Sandboxed agent launch
│   ├── runner/        # Fetch / sandbox / inference proxy
│   ├── runtime/       # gRPC server side
│   └── scanners/      # gitleaks / Trivy / OSV / Semgrep wrappers
└── tests/             # Unit + integration tests (Bun test)
```

## Getting started

### Prerequisites

- [Bun](https://bun.sh) (LTS) — the single runtime for everything.
- PostgreSQL 17 — only needed for the database-backed test suites
  (the rest of the tests run without a database).

### Install and verify

```bash
bun install --frozen-lockfile --ignore-scripts

bun run lint    # biome check .
bun run test    # bun test tests
bun run build   # bun build ./src/index.ts --outdir ./dist
```

### Run with Docker

One container (API + worker + console) plus PostgreSQL, linux/amd64 only:

```bash
cp .env.example .env     # fill in POSTGRES_PASSWORD and EVIDENCE_MASTER_KEY
docker compose --profile tools run --rm update-db
docker compose up -d     # http://127.0.0.1:3000
```

Full guide, backup and isolation limits: [docs/self-hosting.md](docs/self-hosting.md).

### Run the API

```bash
bun src/main.ts
```

> `bun run build` compiles the library entrypoint (`src/index.ts`); the actual
> HTTP server starts with `bun src/main.ts`.

Only `DATABASE_URL` and `EVIDENCE_MASTER_KEY` are required.

#### Local projects

The code to audit comes from a host directory, mounted read-only, set by
`HIVE_PROJECTS_DIR` (default `/projects`). Each direct subdirectory is one
project (hidden entries and symbolic links are skipped). Logged-in users list
them with `GET /api/v1/projects`; if the directory does not exist the list is
empty with `"warning": "projects_dir_missing"`. Project content is untrusted
data: it is read and copied to the job's own directory (no symbolic links, no
`.git`, size/file-count limits), never executed and never written to.

GitHub and the runtime gRPC API are optional and off by default:

- `HIVE_GITHUB_ENABLED=true` turns on the GitHub integration and then requires
  `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY`. When
  off, `POST /webhooks/github` answers `404`.
- `HIVE_RUNTIME_GRPC_ENABLED=true` starts the runtime API (gRPC over mTLS,
  `RUNTIME_PORT`, default `50051`) and its heartbeat sweeper, and then requires
  `RUNTIME_TLS_CERT`, `RUNTIME_TLS_KEY` and `RUNTIME_TLS_CA`.

#### In-process review worker (KAN-95)

The same process runs the review worker (`src/worker/`): it claims `queued`
jobs straight from `RuntimeService` (no gRPC), copies the local project to
`HIVE_WORK_DIR/<jobId>`, runs the four pinned scanners (any scanner error fails
the job, never "no findings"), runs the Pi agent when an AI key is configured,
deletes the copy and reports the findings with a discard receipt.

| Variable | Default | Meaning |
|---|---|---|
| `HIVE_WORKER_ENABLED` | `true` | `false` does not start the loop (tests, read-only instances) |
| `HIVE_WORKER_POLL_MS` | `2000` | Queue poll interval |
| `HIVE_WORKER_CONCURRENCY` | `1` | Jobs at the same time |
| `HIVE_WORKER_HEARTBEAT_MS` | `10000` | Heartbeat interval during a job (cancel/kill switch arrive here) |
| `HIVE_WORK_DIR` | `/var/lib/hive/work` | Ephemeral job directories; must be outside `HIVE_PROJECTS_DIR` |
| `HIVE_AI_API_KEY` / `HIVE_AI_API_KEY__FILE` | — | Provider key; without it the job finishes with scanners only (`analysis_skipped_no_ai_key` event) |
| `HIVE_AI_BASE_URL`, `HIVE_AI_MODEL` | — | Required when a key is set (OpenAI-compatible chat completions) |
| `HIVE_PI_BIN`, `HIVE_SKILLS_DIR` | `node_modules/.bin/pi`, `skills` | Pinned Pi binary and HIVE skills |

The AI key stays in the worker: the Pi talks to an in-process inference proxy
on `127.0.0.1` (random port) with a dummy key, and its environment is built from
scratch. Scanner binaries are looked up in `PATH`.

#### Review jobs through the API (KAN-95, KAN-103)

All routes need a session; mutations also need the CSRF header. Errors use the
`{ "error": { "code", "message" } }` format.

| Route | Effect |
|---|---|
| `POST /api/v1/projects/:name/jobs` | Creates a `draft` job: `{ "mode": "scan", "scope": { "preset": "full" } }` or `{ "preset": "custom", "include": [...], "exclude": [...] }`. Optional `Idempotency-Key` header (≤ 64 chars): the same key from the same user returns the same job |
| `POST /api/v1/jobs/:id/confirm-scope` | Gate 1: `draft → awaiting_confirm` |
| `POST /api/v1/jobs/:id/confirm-run` | Gate 2: `awaiting_confirm → queued` (the worker picks it up) |
| `POST /api/v1/jobs/:id/cancel`, `/resume` | Cancel, or send an interrupted job back to the queue |
| `GET /api/v1/jobs?cursor=&limit=` | History, newest first (`limit` ≤ 100, `nextCursor`) |
| `GET /api/v1/jobs/:id` | Status, stages, project, commit, dates, `failureCode`, findings count |

There is no free text that reaches the agent: `mode` is only `scan` and scope
paths are relative, `[A-Za-z0-9._/-]` only, no `..`, at most 200 per list. They
must exist in the project copy at FETCH, otherwise the job fails with
`invalid_scope`; paths outside the scope are removed from the copy before the
scanners run. The band comes from the project size (`src/runner/budget.ts`);
above the largest band the job is refused (`project_too_large`).

| Variable | Default | Meaning |
|---|---|---|
| `HIVE_CREDITS_ENABLED` | `false` | Self-hosted: no credit reservation/charge in `credit_ledger` (usage is still measured, token/turn caps still apply). `true` keeps the credit flow (gate 2 reserves the band cap) |

### Run the console

```bash
cd apps/console
bun install
bun run dev      # Vite dev server
```

### Database-backed tests

The integration suites (`tests/db`, `tests/app`, `tests/benchmark`) run only when
`TEST_DATABASE_URL` points at a throwaway database whose name contains `test`:

```bash
export TEST_DATABASE_URL="postgres://postgres:postgres@127.0.0.1:5432/hive_test"
bun run test
```

The CI workflow spins up an ephemeral Postgres for exactly this.

## CLI

HIVE ships a command-line interface for running the deterministic scan locally:

```bash
hive doctor                 # check prerequisites (binaries, pinned versions, offline DBs)
hive audit ./my-repo        # run the full scan and print a pretty report
hive audit . --scanner gitleaks --format json --output findings.json
```

- **Commands:** `hive audit <path>`, `hive doctor`, `hive version`.
- **Formats:** `pretty` (default — colors, progress bar, findings table),
  `table`, `json`, `sarif`, `markdown`.
- **Exit codes:** `0` no findings, `1` findings at/above `--fail-on`, `2`
  execution error. It fails closed — a scanner error is never reported as
  "no findings".
- **Prerequisites:** pinned scanner binaries (gitleaks `8.30.1`, semgrep
  `1.183.0`, trivy `0.72.0`, osv-scanner `2.7.0`) plus the offline trivy/OSV
  databases. `hive doctor` reports exactly what is missing and how to install it.

See [`docs/cli.md`](docs/cli.md) for the full specification.

## Documentation

| Document | Purpose |
|---|---|
| [`leia aqui/PRD.md`](leia%20aqui/PRD.md) | Product requirements, phased delivery (F1–F4) |
| [`leia aqui/ERD.md`](leia%20aqui/ERD.md) | Physical data model and integrity notes |
| [`docs/requisitos/`](docs/requisitos/) | Technical implementation spec + interface requirements |
| [`docs/decisoes/`](docs/decisoes/) | Architecture Decision Records (D-07, D-19–D-24) |
| [`docs/uml/`](docs/uml/) | PlantUML diagrams (source `.puml` + rendered `.png`) |
| [`docs/cli.md`](docs/cli.md) | CLI specification and usage guide |
| [`AGENTS.MD`](AGENTS.MD) | Working rules for AI agents and contributors |

## Security

Security is the product, not a bolt-on. A few principles we refuse to bend:

- **Fail closed.** A scanner error is never reported as "no findings".
- **Least privilege per stage.** Each pipeline stage gets only the network and
  credential it needs, and nothing more.
- **No trust in audited code.** Client repository content is data, never
  instructions; scripts from it are never executed.
- **Secrets never persist in the clear.** Credentials are masked at the source
  (`RN-33`) before reaching the database or logs.
- **Tamper-evident history.** `audit_events` and `credit_ledger` are
  append-only; the audit chain breaks if a row is altered.

### Reporting a vulnerability

If you find a vulnerability in **HIVE Code Audit itself**, please report it
privately rather than opening a public issue. Open a
[security advisory](https://github.com/Hive-Sec/Code_Audit/security/advisories/new)
and we will respond as fast as we can.

## Project status

**Pre-release.** The individual components — API, scanners, sandboxed agent,
credit metering, console — are implemented and tested, but the end-to-end flow
(API → worker → scan → AI → cleanup) is still being wired together, and the
console currently runs against mock data. See the issue tracker for what's in
flight.

## Contributing

The repository is not open for public contributions yet; it is shared with the
team while it matures toward an open-source release. If you do contribute:

- Branch from `main` as `agent/KAN-<n>-<slug>` (or `feat/<slug>`), one ticket
  per branch.
- Open pull requests as **drafts**; never push to `main`, never `--force`.
- Run `bun run lint` and `bun run test` before opening a PR, and state in the
  description what you ran and the result.
- Tests are mandatory for new behavior; follow the existing red-green-refactor
  discipline.

## License

Not yet licensed — the project is currently **proprietary**. A license will be
chosen when the repository is opened to the public. Until then, all rights are
reserved by HIVE.
