#!/usr/bin/env bash
# Loop que roda no agente pi do usuário (não no Claude Code): busca o
# próximo ticket KAN não implementado, manda o pi implementar numa branch,
# e só mergeia em main se `bun test` e `bun run lint` passarem.
#
# Requer: curl, jq, git, bun, pi (~/.pi/agent/bin/pi ou no PATH).
# Variáveis de ambiente obrigatórias:
#   JIRA_EMAIL        e-mail da conta Atlassian
#   JIRA_API_TOKEN    token de API Jira (id.atlassian.com/manage-profile/security/api-tokens)
# Opcionais:
#   JIRA_BASE_URL     default https://hive-sec-agent.atlassian.net
#   JIRA_PROJECT      default KAN
#   PI_BIN            default pi
#   MAX_TICKETS       default 0 (sem limite; roda até acabar ticket ou falhar)
set -euo pipefail

JIRA_BASE_URL="${JIRA_BASE_URL:-https://hive-sec-agent.atlassian.net}"
JIRA_PROJECT="${JIRA_PROJECT:-KAN}"
PI_BIN="${PI_BIN:-pi}"
MAX_TICKETS="${MAX_TICKETS:-0}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SKILL_DIR="$REPO_ROOT/scripts/pi-ticket-loop"

# Tickets a pular sempre: já implementados fora do loop, ou não são
# "codar + testar + mergear numa passada" (spike de decisão, infra real
# de alto risco). Edite esta lista conforme o trabalho avança.
SKIP_KEYS=("KAN-36" "KAN-34" "KAN-30" "KAN-85" "KAN-35")

: "${JIRA_EMAIL:?defina JIRA_EMAIL}"
: "${JIRA_API_TOKEN:?defina JIRA_API_TOKEN}"

jira() {
  # jira <method> <path> [body-json]
  local method="$1" path="$2" body="${3:-}"
  local args=(-sS -u "$JIRA_EMAIL:$JIRA_API_TOKEN" -H "Content-Type: application/json" -X "$method")
  [[ -n "$body" ]] && args+=(-d "$body")
  curl "${args[@]}" "$JIRA_BASE_URL$path"
}

slugify() {
  echo "$1" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g' | cut -c1-40
}

skip_contains() {
  local key="$1"
  for s in "${SKIP_KEYS[@]}"; do [[ "$s" == "$key" ]] && return 0; done
  return 1
}

next_ticket() {
  local jql="project = $JIRA_PROJECT AND statusCategory != Done AND issuetype not in (Epic) ORDER BY Rank ASC"
  local resp
  resp="$(jira GET "/rest/api/3/search/jql?jql=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$jql")&maxResults=50&fields=summary,description")"
  echo "$resp" | jq -c '.issues[]'
}

transition_to_done() {
  local key="$1"
  local tr
  tr="$(jira GET "/rest/api/3/issue/$key/transitions" | jq -r '.transitions[] | select(.to.statusCategory.key=="done") | .id' | head -1)"
  [[ -n "$tr" ]] && jira POST "/rest/api/3/issue/$key/transitions" "{\"transition\":{\"id\":\"$tr\"}}" >/dev/null
}

comment_on() {
  local key="$1" text="$2"
  local body
  body="$(jq -nc --arg t "$text" '{body:{type:"doc",version:1,content:[{type:"paragraph",content:[{type:"text",text:$t}]}]}}')"
  jira POST "/rest/api/3/issue/$key/comment" "$body" >/dev/null
}

run_one() {
  local issue="$1"
  local key summary description
  key="$(echo "$issue" | jq -r '.key')"
  summary="$(echo "$issue" | jq -r '.fields.summary')"
  description="$(echo "$issue" | jq -r '.fields.description // "" | if type=="object" then (.. | .text? // empty) else . end' 2>/dev/null | tr '\n' ' ')"

  if skip_contains "$key"; then
    echo "[$key] na lista de skip — pulando."
    return 2
  fi

  echo "=== [$key] $summary ==="
  cd "$REPO_ROOT"
  git checkout main
  git pull --ff-only
  local branch="feat/${key,,}-$(slugify "$summary")"
  git checkout -b "$branch"

  local prompt
  prompt="Ticket $key: $summary

Critérios de aceite / descrição:
$description

Implemente este ticket neste repositório seguindo exatamente o SKILL.md em scripts/pi-ticket-loop/SKILL.md."

  if ! "$PI_BIN" -p --skill "$SKILL_DIR" -- "$prompt"; then
    echo "[$key] pi retornou erro — não mergeando."
    comment_on "$key" "Loop automático (pi) tentou implementar e falhou ao executar. Branch $branch deixada para revisão humana."
    git checkout main
    return 1
  fi

  if ! bun test tests || ! bun run lint; then
    echo "[$key] testes ou lint falharam — não mergeando."
    comment_on "$key" "Loop automático (pi) implementou o ticket na branch $branch, mas bun test / bun run lint falharam. Não foi mergeado — revisão humana necessária."
    git checkout main
    return 1
  fi

  git add -A
  git commit -m "feat: implementa $key via loop automático do pi

Co-Authored-By: pi-ticket-loop <noreply@local>" || true
  git checkout main
  git merge --no-ff "$branch" -m "Merge $branch: $key via loop automático do pi"
  git push origin main

  transition_to_done "$key"
  comment_on "$key" "Implementado e mergeado em main pelo loop automático (pi), branch $branch. bun test e bun run lint verdes antes do merge."
  echo "[$key] mergeado e fechado."
  return 0
}

main() {
  local count=0
  while true; do
    if [[ "$MAX_TICKETS" != "0" && "$count" -ge "$MAX_TICKETS" ]]; then
      echo "Limite de $MAX_TICKETS tickets atingido. Parando."
      break
    fi
    local picked=""
    while IFS= read -r issue; do
      local key
      key="$(echo "$issue" | jq -r '.key')"
      if ! skip_contains "$key"; then
        picked="$issue"
        break
      fi
    done < <(next_ticket)

    if [[ -z "$picked" ]]; then
      echo "Nenhum ticket elegível restante. Parando."
      break
    fi

    if run_one "$picked"; then
      count=$((count + 1))
      continue
    else
      local status=$?
      if [[ "$status" -eq 1 ]]; then
        echo "Falha num ticket — parando o loop para intervenção humana."
        exit 1
      fi
      # status 2: estava na skip list apesar do filtro acima (corrida rara); tenta de novo
    fi
  done
}

main "$@"
