# D-24 — Semgrep CE como mecanismo adicional de SAST

KAN-94 · 2026-11-01 · Status: **aprovada pelo Ysrael**

## Decisão

Adicionar o motor Semgrep CE como scanner local complementar, usando a versão 1.183.0 (licença LGPL-2.1-or-later, conferida nos metadados de distribuição do PyPI em 2026-11-01). O motor roda como processo separado dentro do estágio SCAN, sem acesso à rede e sem enviar métricas ou consultar atualizações.

A HIVE mantém e executa apenas regras próprias, fixas no pacote. Embora o operador tenha confirmado ter licença comercial do Semgrep, decidiu-se criar as regras da HIVE em vez de importar regras do Registry. Não usar o conjunto Semgrep Rules License. A licença das regras permanece separada da licença do motor; o inventário marca o motor como LGPL-2.1-or-later e as regras de terceiros como inexistentes.

## Consequências

- `scan_run` admite `semgrep` sob o mesmo limite de runs e os mesmos perfis fixos dos scanners existentes.
- O helper `runSemgrep` e o normalizador são testados, mas não há implementação/call site de `WorkerPort.runScanner` no código deste repositório. Este pacote amplia a cobertura de regras; não afirmar que jobs de produção já executam Semgrep até o runner conectar esse helper.
- As regras não podem vir do repositório do cliente nem do modelo; argumentos de CLI são constantes e a configuração local é escrita fora da árvore. O wrapper usa `--x-ignore-semgrepignore-files` para impedir que um `.semgrepignore` controlado pelo cliente suprima arquivos. É uma opção interna: a versão fica fixada e cada upgrade deve provar esse comportamento com teste; se a opção desaparecer, o scan falha fechado.
- A saída JSON é recusada se incompleta, seus caminhos são relativizados e validados, e evidências passam pelo mascarador antes de chegar ao normalizador.
- IDs e metadados das regras incluem CWE, categorias OWASP e referências selecionadas ao ASVS 5.0.0; o pacote é autorado pela HIVE e cobre, como heurísticas, as categorias OWASP Web 2025 A01, A02, A04, A05, A07, A08, A09 e A10, além de API Security 2023 API1–API5, API7, API8 e API10. A cobertura varia por linguagem e framework.
- As regras de SQL injection, XSS DOM e SSRF citam os Cheat Sheets correspondentes e aplicam padrões source-to-sink; parâmetros vinculados, `textContent` e validação de destino permanecem mitigações preferíveis. Os metadados identificam ASVS 5.0.0 V1–V5, V6, V8–V9, V11–V12 e V15–V16 quando aplicável; isso não verifica o ASVS integralmente.
- Regras próprias cobrem os 18 identificadores de linguagem Semgrep CE usados neste pacote: C, C++, C#, Dart, Go, Java, JavaScript (incluindo JSX), Kotlin, PHP, Python, Ruby, Rust, Scala, Swift, Terraform, TypeScript, JSON e generic, além de Bash. Não significa cobertura de toda vulnerabilidade nem de toda linguagem existente.
- Limites explícitos: A06:2025 (insecure design), API6:2023 (business flows) e API9:2023 (inventário de APIs) não têm regra SAST genérica confiável; A03:2025 é parcialmente atendida pelos scanners de dependências, não pelas regras Semgrep; A10:2025/API4:2023 só tem heurística de limite de paginação. SSRF, BOLA, BOPLA e BFLA também são achados de revisão, não prova de vulnerabilidade, porque autorização e fluxo de negócio dependem do contexto.
- O motor CE limita algumas análises a uma função; não prometer análise interprocedural/cross-file equivalente ao produto comercial. Regras de sinks diretos são triagem, não prova de exploração; findings continuam sujeitos à análise e confiança do produto.
- Aprovar `LGPL-2.1-or-later` somente para o componente `semgrep` versão `1.183.0`; a policy não libera LGPL em geral. Manter a Semgrep Rules License na lista de licenças proibidas. O aceite desta decisão não aprova regras de terceiros.
- A especificação v2.0 original ainda registra Semgrep fora do produto; esta decisão registra a aprovação posterior e restrita ao motor com regras próprias. Qualquer revisão formal da especificação é separada e não altera os arquivos protegidos neste ticket.

## Fontes

- OWASP Top 10 Web 2025: `https://owasp.org/Top10/2025/`.
- OWASP API Security Top 10 2023: `https://owasp.org/API-Security/editions/2023/en/0x11-t10/`.
- ASVS 5.0.0: `https://owasp.org/www-project-application-security-verification-standard/`.
- Cheat Sheets usados: [SQL Injection Prevention](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html), [DOM-based XSS Prevention](https://cheatsheetseries.owasp.org/cheatsheets/DOM_based_XSS_Prevention_Cheat_Sheet.html), [SSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
- Metadados da versão Semgrep: `https://pypi.org/pypi/semgrep/1.183.0/json` (license expression: `LGPL-2.1-or-later`).
- Regra de exclusão: nunca baixar ou executar regras externas durante um job. O acordo comercial disponível não é usado por esta implementação, que permanece exclusivamente com regras próprias.
