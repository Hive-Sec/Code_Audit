# D-07 — Onde as duas VPS rodam: provedor, região e descarte

KAN-25 · 2026-10-18 · Status: decidido pelo Ysrael, a registrar na revisão da spec

> **Substituída pela D-26** (implantação em Docker). Mantida como registro histórico.

## Decisão

1. **Provedor: Hetzner Cloud**, com Terraform (`infra/terraform`) e `cloud-init`.
2. **Região: Nuremberg, Alemanha (`nbg1`), União Europeia**, para as duas VPS. A variável `location` permite trocar.
3. **Público internacional.** A hospedagem fora do Brasil é declarada no contrato e na política de privacidade, com a base legal da transferência internacional (**RN-36**). A UE dá ao público europeu a hospedagem dentro do GDPR.
4. **Tamanhos iniciais (estimativa, a confirmar com teste de saturação):** VPS A `cpx22` (2 vCPU, 4 GB); VPS B `cpx32` (4 vCPU, 8 GB). Disponibilidade e preço devem ser conferidos no console antes do primeiro `apply`: a série CX estava indisponível em 2026-09 e a Hetzner reajustou preços em 2026-04.
5. **Descarte (RNF-25):** a VPS B é **descartável**: reconstruída a partir da imagem, sem dado persistente de cliente, sem backup. A VPS A guarda dados e tem proteção contra exclusão e backup.

## Política de descarte

- **Clone e achados do job:** vivem em volume efêmero cifrado com chave descartada ao fim do job (KAN-27); o comprovante de descarte é gerado pelo worker (RF-JOB-11).
- **VPS B:** pode ser destruída e recriada a qualquer momento, também por suspeita de comprometimento (`terraform apply -replace=hcloud_server.b`). Credenciais da VPS B são por máquina, revogáveis isoladamente.
- **Chave mestra de envelope (RF-TEN):** o lugar dela ainda depende desta decisão e não está resolvido aqui. Fica a decidir se vai para um cofre externo ou para um arquivo protegido na VPS A.

## Rede (seção 3.3)

Fonte única: `infra/network-rules.json`, lida pelo Terraform e conferida por `tests/infra`.

| Origem | Destino | Porta | Para quê |
|---|---|---|---|
| Internet | VPS A | 80, 443 | Console, API, webhooks |
| VPS B | VPS A | 8443 | API do runtime (mTLS), iniciada pela B |
| Admin (IPs fixos) | VPS A | 22 | SSH |
| VPS A | VPS B | 22 | SSH (bastion) |
| Qualquer outra origem | VPS B | — | **Nenhuma porta de entrada** |

Segunda camada, no host da VPS B (`infra/host/nftables-vps-b.conf`), por conta de serviço: `hive-fetch` só alcança as faixas do GitHub (e bloqueia redes privadas e `169.254.169.254`, RNF-03); `hive-sandbox` só alcança o proxy de inferência em `127.0.0.1:8080` (RNF-01, RNF-02); `hive-proxy` só HTTPS; `hive-worker` só a API do runtime na VPS A.

## Fora deste ticket

- Deploy da aplicação nas VPS (NestJS, worker, proxy) e certificados TLS/mTLS.
- Disco da VPS A cifrado (RNF de criptografia em repouso): a Hetzner não cifra o disco do servidor por padrão; precisa de volume com LUKS ou outro mecanismo.
- Mecanismo de rede do sandbox (`--network=none` no SCAN, só o proxy no ANALYZE): KAN-35. O nftables já nega por padrão ao UID do sandbox.
- Ensaio de reconstrução da VPS B (RNF-25), que exige uma conta Hetzner.
