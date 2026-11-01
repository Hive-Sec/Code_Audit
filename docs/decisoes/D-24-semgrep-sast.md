# D-24 — Semgrep CE como mecanismo adicional de SAST

KAN-94 · 2026-11-01 · Status: **aprovada pelo Ysrael**

## Decisão

Adicionar o motor Semgrep CE como scanner local complementar, usando a versão 1.183.0 (licença LGPL-2.1-or-later, conferida nos metadados de distribuição do PyPI em 2026-11-01). O motor roda como processo separado dentro do estágio SCAN, sem acesso à rede e sem enviar métricas ou consultar atualizações.

A HIVE mantém e executa apenas regras próprias, fixas no pacote. Não usar regras do registry nem o conjunto Semgrep Rules License. A licença das regras permanece separada da licença do motor; o inventário marca o motor como LGPL-2.1-or-later e as regras de terceiros como inexistentes.

## Consequências

- `scan_run` admite `semgrep` sob o mesmo limite de runs e os mesmos perfis fixos dos scanners existentes.
- As regras não podem vir do repositório do cliente nem do modelo; argumentos de CLI são constantes e a configuração local é escrita fora da árvore. O wrapper usa `--x-ignore-semgrepignore-files` para impedir que um `.semgrepignore` controlado pelo cliente suprima arquivos. É uma opção interna: a versão fica fixada e cada upgrade deve provar esse comportamento com teste; se a opção desaparecer, o scan falha fechado.
- A saída JSON é recusada se incompleta, seus caminhos são relativizados e validados, e evidências passam pelo mascarador antes de chegar ao normalizador.
- A lista de regras iniciais cobre taint de request → `eval` em JavaScript/TypeScript e Python, além de desserialização Python com `pickle.loads`; achados incluem CWE quando definido.
- Aprovar `LGPL-2.1-or-later` somente para o componente `semgrep` versão `1.183.0`; a policy não libera LGPL em geral. Manter a Semgrep Rules License na lista de licenças proibidas. O aceite desta decisão não aprova regras de terceiros.
- A especificação v2.0 original ainda registra Semgrep fora do produto; esta decisão registra a aprovação posterior e restrita ao motor com regras próprias. Qualquer revisão formal da especificação é separada e não altera os arquivos protegidos neste ticket.

## Fonte

- Metadados da versão: `https://pypi.org/pypi/semgrep/1.183.0/json` (license expression: `LGPL-2.1-or-later`).
- Regra de exclusão: nunca baixar ou executar regras externas durante um job.
