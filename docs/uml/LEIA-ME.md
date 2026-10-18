# Diagramas UML de implementação — HIVE Code Audit v2.0

Fonte: `entregaveis/HIVE Code Audit — Especificação Técnica de Implementação v2.0.docx - Google Docs.pdf`.

Renderizados com PlantUML (`.puml` → `.png`). Regenerar:

```bash
java -jar plantuml.jar -tpng -o . *.puml
```

## Onde cada tipo de diagrama se aplica

| # | Arquivo | Tipo UML | Seção do doc | Por que aqui |
|---|---------|----------|--------------|--------------|
| 01 | `01-componentes.puml` | **Componentes** | §3.2 "Componentes e onde rodam" | A seção já lista C1..C13 + VPS + responsabilidades. O diagrama mostra dependências e interfaces entre eles (mTLS, proxy, token de escrita). |
| 02 | `02-implantacao.puml` | **Implantação** | §3.3 "Fluxos de rede" | Nós físicos (VPS A/B, GitHub, provedor, gateway) + protocolo/autenticação de cada aresta. É a §3.3 em imagem. |
| 03 | `03-sequencia-job.puml` | **Sequência** | §3.1 "Estágios do job" + RF-JOB/RF-PRQ | Ordem temporal do pipeline FETCH→SCAN→ANALYZE→PUBLISH e os dois tokens (leitura/escrita). |
| 04 | `04-maquina-estados-job.puml` | **Máquina de estados** | RF-JOB (claim, heartbeat, cancelamento, tetos) | Estados e transições do job (retry, cancelamento, falha por teto). |
| 05 | `05-atividade-gates.puml` | **Atividade** | RF-PRQ (gate 3), RF-IA (Fix), RF-CON-05 (três gates) | Decisões de negócio: os três gates e a verificação pós-correção antes da PR. |
| 06 | `06-casos-de-uso.puml` | **Casos de uso** | RF-AUT / RF-CON / RF-ADM | Atores (cliente, analista, admin) × fronteiras do console (F1 interno vs F3 autosserviço). |
| 07 | `07-classes-dominio.puml` | **Classes** | RF-TEN / RF-CRD / RF-FND | Modelo de dados do SaaS (tenant, job, finding, ledger, enums). Base do Postgres + NestJS. |

## Não desenhado (e por quê)

- **Objetos / Comunicação / Pacotes / Tempo**: sem ganho sobre os 7 acima para este tamanho de sistema.
- **Diagrama de classes por módulo NestJS** (controllers/services): só faz sentido quando a F3 (SaaS autosserviço) for implementada — hoje seria especulação.
