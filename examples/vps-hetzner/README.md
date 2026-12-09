> **Sem manutenção.** Implantação de referência em duas VPS (Hetzner), substituída pelo container Docker único (docs/decisoes/D-26). Pode estar desatualizada.

# Exemplo: duas VPS na Hetzner

Terraform, cloud-init, nftables e hardening da implantação original em duas VPS (KAN-25, decisão em `docs/decisoes/D-07-hospedagem.md`).

```
examples/vps-hetzner/
  network-rules.json   regras de firewall da nuvem (seção 3.3)
  host/                nftables, sshd e atualização das faixas do GitHub
  terraform/           servidores, firewalls, chaves SSH, cloud-init
  docs/README.md       guia de uso original (primeiro uso, estado, reconstrução)
  tests/               conferência das regras de rede
```

Nada aqui roda no CI. Para conferir as regras localmente:

```sh
bun test examples/vps-hetzner/tests
```
