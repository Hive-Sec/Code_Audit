locals {
  rules = jsondecode(file("${path.module}/../network-rules.json"))

  internet = ["0.0.0.0/0", "::/0"]

  # As VPS se referenciam pelo IP público; o firewall é anexado depois dos servidores,
  # então não há dependência circular.
  addr = {
    internet = local.internet
    admin    = var.admin_cidrs
    vps_a    = ["${hcloud_server.a.ipv4_address}/32"]
    vps_b    = ["${hcloud_server.b.ipv4_address}/32"]
  }

  # IP de documentação (RFC 5737) usado como marcador no arquivo do nftables
  nft_placeholder = "192.0.2.1"
}

resource "hcloud_ssh_key" "admin" {
  count      = length(var.admin_ssh_public_keys)
  name       = "hive-admin-${count.index}"
  public_key = var.admin_ssh_public_keys[count.index]
}

# VPS A guarda identidade, cobrança, banco e a credencial de escrita. Não é descartável.
resource "hcloud_server" "a" {
  name        = "hive-a"
  server_type = var.server_type_a
  image       = var.image
  location    = var.location
  ssh_keys    = hcloud_ssh_key.admin[*].id
  backups     = true

  delete_protection  = true
  rebuild_protection = true

  user_data = templatefile("${path.module}/cloud-init/vps-a.yaml.tftpl", {
    ssh_keys  = var.admin_ssh_public_keys
    domain    = var.domain
    nftables  = file("${path.module}/../host/nftables-vps-a.conf")
    sshd_conf = file("${path.module}/../host/sshd-hardening.conf")
  })

  labels = { role = "a", project = "hive-code-audit" }

  lifecycle {
    # Reconfigurar a VPS A é feito sobre a máquina, nunca recriando-a (perderia o banco).
    ignore_changes = [user_data]
  }
}

# VPS B executa código de terceiro e não guarda nada que valha ser roubado (RNF-25):
# é reconstruída a partir da imagem, sem dado persistente de cliente.
resource "hcloud_server" "b" {
  name        = "hive-b"
  server_type = var.server_type_b
  image       = var.image
  location    = var.location
  ssh_keys    = hcloud_ssh_key.admin[*].id
  backups     = false

  user_data = templatefile("${path.module}/cloud-init/vps-b.yaml.tftpl", {
    ssh_keys = var.admin_ssh_public_keys
    nftables = replace(
      file("${path.module}/../host/nftables-vps-b.conf"),
      local.nft_placeholder,
      hcloud_server.a.ipv4_address,
    )
    sshd_conf      = file("${path.module}/../host/sshd-hardening.conf")
    github_script  = file("${path.module}/../host/hive-github-ranges.sh")
    github_service = file("${path.module}/../host/hive-github-ranges.service")
    github_timer   = file("${path.module}/../host/hive-github-ranges.timer")
  })

  labels = { role = "b", project = "hive-code-audit" }
}

resource "hcloud_firewall" "a" {
  name = "hive-a"

  dynamic "rule" {
    for_each = local.rules.vps_a.inbound
    content {
      direction   = "in"
      description = rule.value.description
      protocol    = rule.value.protocol
      port        = rule.value.port
      source_ips  = flatten([for s in rule.value.sources : local.addr[s]])
    }
  }

  dynamic "rule" {
    for_each = local.rules.vps_a.outbound
    content {
      direction       = "out"
      description     = rule.value.description
      protocol        = rule.value.protocol
      port            = rule.value.port
      destination_ips = flatten([for d in rule.value.destinations : local.addr[d]])
    }
  }
}

resource "hcloud_firewall" "b" {
  name = "hive-b"

  dynamic "rule" {
    for_each = local.rules.vps_b.inbound
    content {
      direction   = "in"
      description = rule.value.description
      protocol    = rule.value.protocol
      port        = rule.value.port
      source_ips  = flatten([for s in rule.value.sources : local.addr[s]])
    }
  }

  dynamic "rule" {
    for_each = local.rules.vps_b.outbound
    content {
      direction       = "out"
      description     = rule.value.description
      protocol        = rule.value.protocol
      port            = rule.value.port
      destination_ips = flatten([for d in rule.value.destinations : local.addr[d]])
    }
  }
}

resource "hcloud_firewall_attachment" "a" {
  firewall_id = hcloud_firewall.a.id
  server_ids  = [hcloud_server.a.id]
}

resource "hcloud_firewall_attachment" "b" {
  firewall_id = hcloud_firewall.b.id
  server_ids  = [hcloud_server.b.id]
}
