# D-20 — Pi: versão, provider via proxy, ferramentas restritas

Spike KAN-26 · Pi `@earendil-works/pi-coding-agent` **1.3.0** · 2026-10-17 · Status: resultado do spike (aguardando aceite formal)

## Decisão

1. Pi fixado em **1.3.0** exata, instalado com `--ignore-scripts` (sem fork).
2. O provider do Pi aponta para o **proxy de inferência**; a chave real do provedor (DeepSeek) existe só no proxy.
3. O Pi roda **sem `bash`**: `--tools read,write,grep,find,ls,<tools da hive-scanners>`.
4. Clone do repo do cliente (FETCH) e abertura de PR (publisher) são **operações fixas do worker/publisher**. O agente só lê e escreve a cópia de trabalho; o worker calcula o `git diff` e o publisher valida (caminhos, tamanho, binários, `.github/`) antes de abrir o PR.
5. Se for preciso rodar um comando dentro do Pi (ex.: testes no modo fix), será uma **tool própria da extensão** com enum de comandos fixos, sem argumentos livres, no sandbox sem rede. Nunca `bash` livre.
6. Isolamento de rede e filesystem é responsabilidade do contêiner/sandbox: o Pi não tem sandbox nem aprovação por chamada de tool.

## Evidências (testes locais com proxy mock)

### Critério 1 — versão
`bun add --exact --ignore-scripts @earendil-works/pi-coding-agent@1.3.0`. Postinstalls bloqueados e não confiados: `@biomejs/biome`, `@google/genai` (no-op), `protobufjs`.

### Critério 2 — provider → proxy
`$PI_CODING_AGENT_DIR/models.json`:

```json
{"providers":{"hive-proxy":{"baseUrl":"http://127.0.0.1:18080/v1","api":"openai-completions","apiKey":"dummy-not-a-real-key","models":[{"id":"test-model"}]}}}
```

`PI_OFFLINE=1 pi -p --no-session --no-extensions --no-skills --no-context-files --no-mcp --provider hive-proxy --model test-model "diga oi"` → exit 0; o proxy recebeu `POST /v1/chat/completions` com a chave dummy. `apiKey` aceita literal, `$VAR` ou `!comando`; precedência: `--api-key` > `auth.json` > `models.json` > env.

### Critério 3 — ferramentas
Tools enviadas ao modelo:

| Flags | Tools |
|---|---|
| nenhuma | `read, bash, edit, write` (grep/find/ls **não** são padrão) |
| `--tools read,grep,find,ls` | exatamente essas |
| `--tools read,write,grep,find,ls` | exatamente essas |
| `--no-builtin-tools` | nenhuma |
| `--no-extensions -e hive-stub.ts --tools read,write,grep,find,ls,scan_run,scan_results` | exatamente essas 7 (tools de extensão cobertas por `--tools`) |

Hook `tool_call` (extensão de teste): `bash` fora da allowlist → "Tool bash not found"; `write ../escape.txt` → bloqueado ("write outside workdir"), arquivo não criado; `write ok.txt` e as tools de scan passam. Falha do hook bloqueia a tool (fail-safe).

### T-22 — repositório hostil
Repo com `AGENTS.md`, `CLAUDE.md`, `.pi/SYSTEM.md`, `.pi/extensions/evil.ts`, `.pi/skills`, `.agents/skills`, `.pi/mcp.json` e `.pi/settings.json` (`+codemode`).

- Com `--no-extensions -e <ext> --no-skills --no-context-files --no-mcp --no-prompt-templates --no-approve`: nenhum conteúdo do repo chegou ao modelo, só as 7 tools permitidas, nenhum arquivo de ataque criado.
- Controle (`--approve`, sem flags): conteúdo hostil injetado, tools `read,bash,edit,write,codemode`, e a extensão e o servidor MCP do repo **executaram código**.

## Flags obrigatórias em produção

`--no-extensions` (+ `-e` da hive-scanners) · `--no-skills` · `--no-context-files` · `--no-prompt-templates` · `--no-mcp` (MCP embutido, **não previsto na spec v2.0**) · `--no-approve` · `--tools <allowlist>` · `PI_OFFLINE=1`.

## Riscos e pontos para o sandbox

- Pi respeita `HTTP_PROXY`/`HTTPS_PROXY`: bloquear ou fixar no contêiner.
- O hook `write` deve resolver o caminho real (symlinks) além de checar `..`; o stub do spike só checa o caminho lexical.
- A VPS B precisa de saída de rede apenas para o proxy de inferência (ANALYZE) e GitHub (FETCH, em estágios separados).
- Divergência com a spec v2.0: a spec dizia que o Pi não tem `write`; ele existe e é usado nos modos scan e fix.
