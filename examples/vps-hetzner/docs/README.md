> **Sem manutenção.** Ver `examples/vps-hetzner/README.md`.

# Infraestrutura (KAN-25)

Duas VPS na Hetzner Cloud (Nuremberg), provisionadas por Terraform. Decisão em `docs/decisoes/D-07-hospedagem.md`.

## Estrutura

```
examples/vps-hetzner/
  network-rules.json         regras de firewall da nuvem (seção 3.3), fonte única
  host/                      arquivos que vão para dentro das máquinas
    nftables-vps-a.conf
    nftables-vps-b.conf      política por conta de serviço (RNF-01 a RNF-03)
    sshd-hardening.conf
    hive-github-ranges.*     atualiza as faixas do GitHub no nftables da B
  terraform/                 servidores, firewalls, chaves SSH, cloud-init
```

## Primeiro uso

```sh
export HCLOUD_TOKEN=...                 # token do projeto Hetzner; nunca vai para o repositório
cd examples/vps-hetzner/terraform
cat > hive.auto.tfvars <<'EOF'          # *.tfvars está no .gitignore
admin_ssh_public_keys = ["ssh-ed25519 AAAA..."]
admin_cidrs           = ["203.0.113.10/32"]
domain                = "app.exemplo.com"
EOF
terraform init
terraform plan
terraform apply
```

Depois do `apply`, aponte o DNS de `domain` para `vps_a_ipv4`. A VPS B não tem porta de entrada: o acesso é pela A.

```sh
ssh -J hive-admin@<vps_a_ipv4> hive-admin@<vps_b_ipv4>
```

## Estado do Terraform

O `terraform.tfstate` contém IPs e metadados e **não** deve ir para o Git. Para uso por mais de uma pessoa, configure um backend remoto cifrado antes do primeiro `apply`.

## Reconstruir a VPS B (descartável)

A VPS B não guarda dado de cliente. Para reconstruí-la (rotina ou suspeita de comprometimento):

```sh
terraform apply -replace=hcloud_server.b
```

A máquina nova nasce da imagem com o `cloud-init`. O IP muda, e o firewall e as regras da VPS A que citam o IP da B são atualizados no mesmo `apply`. Depois: revogar o certificado de cliente da máquina antiga e emitir o da nova.

## Verificação

- CI: removido (KAN-110). Localmente: `terraform fmt -check`, `terraform validate` e `nft -c` (sintaxe do nftables); `bun test examples/vps-hetzner/tests` confere as regras contra a seção 3.3.
- Ensaio de reconstrução (RNF-25): ainda não feito, exige conta e token Hetzner.
- A VPS A não deve ser recriada: tem `delete_protection`, `rebuild_protection` e ignora mudanças de `user_data`. Mudanças de configuração nela são aplicadas sobre a máquina.
