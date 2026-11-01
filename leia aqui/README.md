# Leia aqui — HIVE Code Audit

Esta pasta reúne uma visão de produto e uma documentação técnica do banco:

1. [PRD.md](PRD.md) — produto, personas, funcionalidades, arquitetura, estado real da implementação e pendências de lançamento.
2. [ERD.md](ERD.md) — dicionário detalhado do esquema PostgreSQL implementado: tipos, nulabilidade, chaves, constraints, índices, RLS, triggers, funções e lacunas.
3. [ERD.mmd](ERD.mmd) — fonte Mermaid standalone do diagrama físico, para visualização/exportação em ferramenta compatível.

**Leitura importante:** o PRD distingue implementação existente de funcionalidades planejadas. O ERD é baseado nas migrações SQL atuais, não na UML conceitual nem em uma base de produção. As especificações normativas em `docs/requisitos/` e as migrações em `db/migrations/` continuam sendo as fontes de verdade.
