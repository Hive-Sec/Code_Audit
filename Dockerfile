# syntax=docker/dockerfile:1
# Imagem única do HIVE Code Audit (D-26, KAN-113): API NestJS + worker em
# processo + build estático do console. Só linux/amd64 por enquanto.

# ---------------------------------------------------------------------------
# Scanners fixados: download com checksum oficial conferido (sem `curl | sh`).
# ---------------------------------------------------------------------------
FROM debian:bookworm-slim AS scanners
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /tmp/scanners
RUN set -eu \
 && curl -fsSL -o gitleaks_8.30.1_linux_x64.tar.gz \
      https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz \
 && echo "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb  gitleaks_8.30.1_linux_x64.tar.gz" | sha256sum -c - \
 && curl -fsSL -o trivy_0.72.0_Linux-64bit.tar.gz \
      https://github.com/aquasecurity/trivy/releases/download/v0.72.0/trivy_0.72.0_Linux-64bit.tar.gz \
 && echo "bbb64b9695866ce4a7a8f5c9592002c5961cab378577fa3f8a040df362b9b2ea  trivy_0.72.0_Linux-64bit.tar.gz" | sha256sum -c - \
 && curl -fsSL -o osv-scanner_linux_amd64 \
      https://github.com/google/osv-scanner/releases/download/v2.7.0/osv-scanner_linux_amd64 \
 && echo "160c6253e2922e9e0a6a9771c5c4c40a4b3c6090b34a3cdd5e80c96cc2e4218b  osv-scanner_linux_amd64" | sha256sum -c - \
 && mkdir -p /out \
 && tar -xzf gitleaks_8.30.1_linux_x64.tar.gz gitleaks \
 && tar -xzf trivy_0.72.0_Linux-64bit.tar.gz trivy \
 && install -m 0755 gitleaks /out/gitleaks \
 && install -m 0755 trivy /out/trivy \
 && install -m 0755 osv-scanner_linux_amd64 /out/osv-scanner

# ---------------------------------------------------------------------------
# Semgrep: venv construído sobre a mesma base da imagem final, para que o
# python3 do venv seja o mesmo instalado em runtime. Só wheels.
# ---------------------------------------------------------------------------
FROM oven/bun:1.4-debian AS semgrep
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv \
 && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/semgrep \
 && /opt/semgrep/bin/pip install --no-cache-dir --only-binary=:all: semgrep==1.183.0

# ---------------------------------------------------------------------------
# Console: build estático do Vite.
# ---------------------------------------------------------------------------
FROM oven/bun:1.4-debian AS console
# O script de tokens e o vite usam `#!/usr/bin/env node`; sem Node na imagem,
# o próprio bun atende como `node`.
RUN command -v node >/dev/null 2>&1 || ln -s "$(command -v bun)" /usr/local/bin/node
WORKDIR /app/apps/console
COPY apps/console/package.json apps/console/bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY apps/console/ ./
WORKDIR /app
RUN bun run --cwd apps/console tokens \
 && bun run --cwd apps/console build

# ---------------------------------------------------------------------------
# Dependências de runtime da raiz: só `dependencies` (o Pi vem daqui);
# `devDependencies` são lint e tipos, nada usado em runtime.
# ---------------------------------------------------------------------------
FROM oven/bun:1.4-debian AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

# ---------------------------------------------------------------------------
# Imagem final.
# ---------------------------------------------------------------------------
FROM oven/bun:1.4-debian
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git python3 \
 && rm -rf /var/lib/apt/lists/*
# O Pi (node_modules/.bin/pi) usa `#!/usr/bin/env node`; o bun atende como node.
RUN command -v node >/dev/null 2>&1 || ln -s "$(command -v bun)" /usr/local/bin/node
RUN groupadd --system --gid 10001 hive \
 && useradd --system --uid 10001 --gid hive --no-create-home \
      --home-dir /nonexistent --shell /usr/sbin/nologin hive

COPY --from=scanners /out/gitleaks /out/trivy /out/osv-scanner /usr/local/bin/
COPY --from=semgrep /opt/semgrep /opt/semgrep
RUN ln -s /opt/semgrep/bin/semgrep /usr/local/bin/semgrep

WORKDIR /app
# Código da aplicação fica com dono root: o usuário hive só lê.
COPY package.json bun.lock ./
COPY --from=deps /app/node_modules ./node_modules
COPY src ./src
COPY db ./db
COPY scripts ./scripts
COPY skills ./skills
COPY proto ./proto
COPY --from=console /app/apps/console/dist ./apps/console/dist
COPY --chmod=0755 docker/entrypoint.sh ./docker/entrypoint.sh

# Volumes nomeados herdam dono e modo destes diretórios na primeira montagem.
RUN mkdir -p /var/lib/hive/cache /var/lib/hive/work \
 && chown -R hive:hive /var/lib/hive \
 && chmod 0700 /var/lib/hive/cache /var/lib/hive/work

# HOME=/tmp: com o rootfs só leitura, semgrep e bun precisam de um HOME gravável
# (tmpfs no compose). O Pi recebe um HOME próprio e vazio por job.
ENV XDG_CACHE_HOME=/var/lib/hive/cache \
    HIVE_WORK_DIR=/var/lib/hive/work \
    HIVE_PROJECTS_DIR=/projects \
    HIVE_CONSOLE_DIST=/app/apps/console/dist \
    PORT=3000 \
    NODE_ENV=production \
    HOME=/tmp

USER hive
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["bun", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 3000}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["/app/docker/entrypoint.sh"]
