#!/bin/sh
# Entrypoint da imagem do HIVE Code Audit (KAN-113, D-26).
#
#   (sem argumentos)       aplica as migrações e sobe a API + worker em processo
#   update-db              baixa/atualiza as bases offline do Trivy e do OSV e sai
#   admin-reset-password   repassa para `bun run admin:reset-password`
#
# HIVE_SKIP_MIGRATIONS=true pula as migrações na subida.
set -eu

cd /app

update_db() {
  cache="${XDG_CACHE_HOME:?XDG_CACHE_HOME is required}"
  mkdir -p "$cache/trivy"

  # Único momento em que o container baixa bases: os scans usam
  # --skip-db-update/--skip-java-db-update/--offline-scan (Trivy) e
  # --offline/--offline-vulnerabilities (OSV).
  echo "update-db: downloading Trivy vulnerability database"
  trivy image --download-db-only --no-progress --cache-dir "$cache/trivy"
  echo "update-db: downloading Trivy Java database"
  trivy image --download-java-db-only --no-progress --cache-dir "$cache/trivy"

  # O OSV-Scanner baixa a base de cada ecossistema encontrado nos projetos
  # escaneados. Sem projetos montados, varre um diretório vazio (nada a baixar).
  src="${HIVE_PROJECTS_DIR:-/projects}"
  empty=""
  if [ ! -d "$src" ]; then
    echo "update-db: $src not found; OSV databases are downloaded per ecosystem found, so none will be fetched" >&2
    empty="$(mktemp -d)"
    src="$empty"
  fi
  echo "update-db: downloading OSV offline databases for the ecosystems in $src"
  set +e
  osv-scanner scan source --offline-vulnerabilities --download-offline-databases \
    --recursive --format json --output-file /dev/null --verbosity error "$src"
  code=$?
  set -e
  if [ -n "$empty" ]; then rmdir "$empty"; fi
  # 0 = sem vulnerabilidades, 1 = vulnerabilidades encontradas, 128 = nenhum pacote.
  case "$code" in
    0 | 1 | 128) ;;
    *)
      echo "update-db: osv-scanner failed with exit code $code" >&2
      exit "$code"
      ;;
  esac
  echo "update-db: done"
}

case "${1:-}" in
  update-db)
    update_db
    ;;
  admin-reset-password)
    shift
    exec bun run admin:reset-password -- "$@"
    ;;
  "")
    if [ "${HIVE_SKIP_MIGRATIONS:-false}" != "true" ]; then
      bun run migrate up
    fi
    exec bun src/main.ts
    ;;
  *)
    echo "usage: entrypoint.sh [update-db | admin-reset-password --user NAME [--password-file PATH]]" >&2
    exit 2
    ;;
esac
