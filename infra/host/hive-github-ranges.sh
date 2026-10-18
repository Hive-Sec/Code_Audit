#!/bin/sh
# Atualiza o conjunto github_v4 do nftables com as faixas IPv4 publicadas pelo GitHub.
# Roda como root, fora da restrição do usuário hive-fetch.
set -eu

ranges=$(curl -fsS --max-time 20 https://api.github.com/meta \
  | jq -r '[.git[], .web[], .api[]] | map(select(contains(":") | not)) | unique | join(", ")')

if [ -z "$ranges" ]; then
  echo "no GitHub ranges returned; keeping the current set" >&2
  exit 1
fi

nft flush set inet hive github_v4
nft add element inet hive github_v4 "{ $ranges }"
