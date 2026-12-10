# Self-hosting with Docker

HIVE Code Audit runs as **one container** (API + in-process review worker +
static console) next to a PostgreSQL container, both defined in
[`compose.yaml`](../compose.yaml). The code to audit comes from a host
directory mounted **read-only**. Decision record:
[D-26](decisoes/D-26-docker-scan-local.md).

## Requirements

- Docker Engine 24+ with Docker Compose v2 (`docker compose`).
- **linux/amd64 only.** The image pins amd64 scanner binaries; arm64 hosts
  (including Apple Silicon without emulation) are not supported yet.
- About 4 GB of RAM for the container (configurable with `HIVE_MEMORY_LIMIT`)
  and a few GB of disk for the offline vulnerability databases.
- Network access during `docker compose build` and `update-db` (GitHub
  releases, PyPI, npm registry, Trivy/OSV databases). Outbound access to your
  AI provider while running, if you configure one.

## Install

```sh
git clone <this repository> hive-code-audit
cd hive-code-audit
cp .env.example .env
```

Fill in the secrets in `.env` (never commit it; it is in `.gitignore`):

```sh
# PostgreSQL password (hex only: it goes inside DATABASE_URL)
openssl rand -hex 24      # -> POSTGRES_PASSWORD
# Evidence encryption key: 64 hex characters
openssl rand -hex 32      # -> EVIDENCE_MASTER_KEY
```

Keep a copy of `EVIDENCE_MASTER_KEY` with your backups: without it, stored
evidence cannot be decrypted.

AI is optional. Without `HIVE_AI_API_KEY` the jobs run the four scanners only.
With a key, set `HIVE_AI_BASE_URL` and `HIVE_AI_MODEL` too (any
OpenAI-compatible endpoint; `.env.example` has DeepSeek, OpenAI and local
Ollama examples). Prefer `HIVE_AI_API_KEY__FILE` / `HIVE_ADMIN_PASSWORD__FILE`
with a mounted secret file over plain variables when you can.

## Add projects

Put each project to audit in its own subdirectory of `./projects` (or point
`HIVE_PROJECTS_HOST_DIR` in `.env` to another host directory):

```text
projects/
  my-api/
  my-web/
```

The directory is mounted read-only at `/projects`. Each job copies the project
to the `hive-work` volume and deletes the copy at the end; project files are
never executed.

## Download the vulnerability databases

```sh
docker compose build
docker compose --profile tools run --rm update-db
```

`update-db` downloads the Trivy databases (vulnerabilities and Java) and the
OSV offline databases into the `hive-cache` volume. **This is the only time the
container downloads databases**: scans run with the scanners' offline flags and
fail closed if a database is missing. OSV downloads one database per ecosystem
found in `./projects`, so run `update-db` again after adding a project in a new
language, and regularly (for example daily) to keep the data current.

## Start

```sh
docker compose up -d
docker compose ps        # hive should become "healthy"
```

On start the container applies the database migrations (`bun run migrate up`)
and then starts the server. Set `HIVE_SKIP_MIGRATIONS=true` to skip that step.

Open <http://127.0.0.1:3000> and log in with `HIVE_ADMIN_USER` /
`HIVE_ADMIN_PASSWORD` (default `admin` / `admin`; they only apply on the first
start).

### Change the admin password

Change it right after the first login. From the command line (the password is
read from the terminal without echo, never from an argument):

```sh
docker compose exec hive /app/docker/entrypoint.sh admin-reset-password --user admin
```

## Exposing it beyond localhost

The compose file publishes `127.0.0.1:3000` only. To reach the console from
other machines, put a TLS reverse proxy (Caddy, nginx, Traefik) in front of it
and set `HIVE_COOKIE_SECURE=true` in `.env`. Do not publish the port on
`0.0.0.0` without TLS.

## Backup and restore

The data that matters is the `pgdata` volume (database) plus `.env`
(especially `EVIDENCE_MASTER_KEY`). `hive-cache` can be rebuilt with
`update-db`; `hive-work` only holds ephemeral job copies.

```sh
# Logical backup
docker compose exec -T postgres pg_dump -U hive -d hive --format=custom > hive-$(date +%F).dump

# Restore into an empty database
docker compose exec -T postgres pg_restore -U hive -d hive --clean --if-exists < hive-YYYY-MM-DD.dump
```

Store backups encrypted; they contain the audit history and encrypted
evidence.

## Updating

```sh
git pull
docker compose build
docker compose up -d                                   # migrations run on start
docker compose --profile tools run --rm update-db      # refresh databases
```

Back up `pgdata` before updating. Migrations only move forward on start.

## Isolation limits

Read [D-26](decisoes/D-26-docker-scan-local.md) before you run it. In short:

- The scanners and the AI agent run **in the same container and as the same
  user as the API**. If audited code exploits one of them, the compromised
  process can read the API environment (`DATABASE_URL`,
  `EVIDENCE_MASTER_KEY`, the AI key) and has outbound network access.
- That is acceptable when you audit **your own code**. It is **not**
  acceptable for untrusted third-party code (client repositories, external
  contributions, suspicious dependencies).
- Mitigations in place: read-only project mount, non-root user (uid 10001),
  read-only root filesystem, `cap_drop: [ALL]`, `no-new-privileges`, process
  and memory limits, no `docker.sock`, offline scanner databases, and an agent
  restricted to read-only tools.
- If you suspect a compromise, recreate the container and **rotate every
  secret** of the instance.

## Not covered yet

- Published images in a registry and image signatures (build locally).
- arm64 images.
