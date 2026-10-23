---
name: hive-ticket-loop
description: Implementar um ticket Jira do projeto KAN dentro deste repositório, do jeito que o HIVE Code Audit exige. Use quando receber um ticket (chave, resumo, descrição/critérios de aceite) e tiver que entregar código + testes para ele, nada mais.
---

# Implementar um ticket KAN neste repositório

Você recebeu um único ticket Jira (chave, resumo, critérios de aceite) para
implementar neste repositório. Siga isto à risca — este pacote é usado por
um loop automático que só mergeia se tudo abaixo for verdade.

## Regras fixas do projeto (não negociáveis)

1. **Coerência com `docs/requisitos/` e `docs/uml/` sempre.** Antes de
   escrever código, releia a seção da especificação técnica e o diagrama
   (classes de domínio, máquina de estados do job, sequência, componentes)
   que cobre a área do ticket. Se o ticket pedir algo que parece divergir
   do que já está desenhado lá, pare e explique o conflito na saída em vez
   de inventar um desenho novo.
2. **Idioma**: comentários de código em pt-BR; nomes de função/variável,
   strings, mensagens de erro, nomes de teste e texto de finding em inglês.
3. **Escopo**: toque só nos arquivos necessários para este ticket. Não
   refatore código não relacionado, não resolva outro ticket "de
   passagem".
4. **Teste é parte da entrega**: todo ticket precisa de teste (`tests/`,
   `bun:test`) cobrindo o critério de aceite, não só a implementação. Sem
   teste novo ou atualizado, o ticket não está pronto.
5. **Rode você mesmo antes de terminar**: `bun test tests` e `bun run
   lint` precisam passar sem erro. Se algo falhar e você não conseguir
   corrigir, pare e diga exatamente o que falhou — não devolva código
   quebrado como se estivesse pronto.
6. **Sem segredo em texto claro** em código, teste, log ou commit (mesma
   regra do produto, RNF-09) — nem mesmo um "exemplo" de chave ou token.
7. **Não mexa em `docs/requisitos/`, `docs/uml/` ou neste `SKILL.md`** —
   eles são a referência, não o alvo do ticket.

## Passo a passo

1. Leia o ticket completo (chave, resumo, critérios de aceite) que foi
   passado no prompt.
2. Localize a parte da spec/diagrama relevante (`docs/requisitos/`,
   `docs/uml/`) e o código já existente na mesma área (`src/`, `tests/`)
   para seguir o padrão já estabelecido (nomes, forma dos módulos, estilo
   dos testes existentes).
3. Implemente o menor conjunto de mudanças que satisfaz todos os
   critérios de aceite do ticket.
4. Escreva/ajuste os testes.
5. Rode `bun test tests` e `bun run lint`; corrija até os dois passarem.
6. Termine com um resumo curto (3–6 linhas) do que foi feito, arquivos
   tocados e qual critério de aceite cada mudança cobre — o driver do loop
   usa esse resumo no comentário do Jira.

Se, em qualquer ponto, o ticket não puder ser implementado com segurança
numa única passada automática (ex.: exige infraestrutura real como
container/rede, ou é um ticket de decisão/spike sem código), **não finja
implementar** — termine dizendo isso explicitamente, para o driver pular o
ticket e avisar o humano.
