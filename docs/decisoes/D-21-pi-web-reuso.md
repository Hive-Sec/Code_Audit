# D-21 — Spike: ler o código do pi-web e decidir o que reaproveitar

KAN-49 · 2026-10-18 · Status: **decidido**

## O que é o pi-web

Não existe `earendil-works/pi-web` oficial. O repositório relevante é
[`agegr/pi-web`](https://github.com/agegr/pi-web) (commit lido:
`df163cdb422f3c3c3c50e7357e8bc7c7354a5f64`, 2026-10-18), um front-end de
navegador para o agente Pi — mesmo `earendil-works/pi` que a HIVE já usa como
motor (C6). Depende diretamente dos pacotes `@earendil-works/pi-*` (versão
1.2.0), então lê o mesmo formato de sessão/eventos que o worker da HIVE vai
produzir.

Outros forks/variantes (`csoop/pi-web`, `jmfederico/pi-web`,
`khangkontum/pi-web` em Go, `icekale/pi-web`) existem, mas `agegr/pi-web` é o
original ativo (7480 estrelas, push no dia da leitura, não é fork) — os
demais ou são forks ou reimplementações menores. A avaliação é só sobre
`agegr/pi-web`.

## Licença

MIT, arquivo `LICENSE` no repositório, copyright `agegr`. Sem cláusula de
copyleft. Permite cópia, adaptação e uso comercial com só a manutenção do
aviso de copyright. **Confirmada** — primeiro critério de aceite cumprido.

Versão a fixar, se algo for copiado: commit `df163cdb422f3c3c3c50e7357e8bc7c7354a5f64`
(tag npm correspondente `0.12.2`), seguindo a mesma regra de commit fixado da
D-23 (nunca depender de tag/branch móvel).

## Acoplamento a Next.js e Tailwind

Alto, nos dois eixos:

- **Next.js**: App Router com ~27 rotas de API (`app/api/*` — sessions, files,
  git, terminal, mcp, skills, models, worktrees...) que os componentes
  consultam via `fetch`. 66 arquivos usam API Next-específica
  (`next/server`, `NextRequest`/`NextResponse`, etc.). Os componentes não são
  "burros": eles esperam o formato de resposta dessas rotas, que por sua vez
  leem arquivos de sessão `.jsonl` do Pi do disco local (`~/.pi/agent/...`).
  Um componente como `MessageView` ou `FileViewer` não roda sem essa camada
  de API por trás.
- **Tailwind**: Tailwind 4 + `app/globals.css` próprio com 2785 linhas
  (tokens de tema, camadas customizadas), mais CSS modules pontuais
  (`ChatMinimap.module.css`). Todo componente usa `className` com utilitárias
  Tailwind diretamente (sem camada de abstração de estilo).

Isso bate com o que o acoplamento HIVE tem hoje: o console interno (E08) é
servido por NestJS (não Next.js) e a UI da HIVE ainda não está definida nesta
spec. Qualquer reuso de componente exige ou adotar Next.js+Tailwind no
console, ou reescrever a busca de dados e o CSS.

## Componentes mapeados (critério de aceite)

| Área pedida | Componente(s) | Nota |
|---|---|---|
| Transcrição | `components/ChatWindow.tsx` (2282 linhas), `components/MessageView.tsx` (2179 linhas), `components/TranscriptNotices.tsx` | Renderiza a conversa completa: markdown, blocos de pensamento (`ThinkingBlock`), mensagens de usuário/assistente, branching de sessão. |
| Cartões de ferramenta | `ToolCallBlock` dentro de `MessageView.tsx` (linha 1176), `components/CodemodeToolView.tsx`, `components/ExtensionWidgets.tsx` | Cartão expansível por chamada de ferramenta, com duração, input/output e um caminho especial para arquivo escrito (`getWrittenFileText`). |
| Diff | `components/FileViewer.tsx` (parser de patch unificado em `diffLines`, linha ~300) + `lib/patch.ts` (`parseUnifiedPatch`, `diffGapLabel`) | Diff com colapso de trechos inalterados (contexto configurável) e navegação por mudança — não é só um `<pre>` do patch bruto. |
| Prévia | `components/FileViewer.tsx` (fonte, markdown, imagem, áudio, PDF, DOCX), `components/ImagePreview.tsx` | Prévia por tipo de arquivo com atualização automática ao mudar o arquivo em disco. |

Nenhum desses componentes é exportado como biblioteca isolada (sem `index.ts`
de biblioteca, sem publicação de subpacote) — são partes de uma SPA única,
acopladas entre si e à API Next por cima.

## Decisão

**Referência, não cópia e não dependência do pacote.**

- **Por quê não depender do pacote `@agegr/pi-web`**: ele é uma aplicação CLI
  completa (`npx @agegr/pi-web`), não uma biblioteca de componentes
  publicada para importar. Não há como consumir só `FileViewer` ou
  `MessageView` sem also trazer as ~27 rotas de API Next e o layout de sessão
  específico do Pi CLI (projetos, worktrees, config de modelo) — nada disso
  serve ao modelo de dados da HIVE (jobs/findings/patches/RLS por tenant).
- **Por quê não copiar os arquivos**: a extração de qualquer componente
  (diff, cartão de ferramenta) arrastaria consigo chamadas a rotas de API
  que não existem no NestJS da HIVE e pressupostos de Tailwind+CSS globais
  de 2785 linhas que colidiriam com o design system do console (ainda não
  definido, mas certamente não Next.js). O esforço de portar seria
  equivalente a reescrever — igual ao caso das `hive-lang-*`/`hive-vuln-*`
  na D-23, candidata boa só como fonte de ideia, não de texto/código.
- **O que vale reaproveitar como referência de desenho** (texto próprio da
  HIVE, nunca cópia de código):
  - O padrão de diff com colapso de contexto e navegação por hunk
    (`diffLines`/`parseUnifiedPatch`) é a UX certa para o relatório de PR da
    HIVE (C8) — escrever algo equivalente em texto próprio.
  - O cartão de chamada de ferramenta expansível (`ToolCallBlock`) é um bom
    modelo para o console mostrar os passos do job (`scan_run`,
    `finding_record` etc. da extensão `hive-scanners`) sem expor prompt
    livre.
  - A prévia de arquivo por tipo (`FileViewer`) informa quais tipos valem
    suporte na visualização de evidência/finding, mas a implementação em si
    não é portável.

## Pendente

- Esta decisão cobre só `pi-web`; a escolha de stack do console interno
  (E08) em si — Next.js, outra coisa, ou renderização server-side simples no
  NestJS — não foi tomada aqui e não é objeto desta spike.
