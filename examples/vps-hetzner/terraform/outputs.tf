output "vps_a_ipv4" {
  description = "Public IP of VPS A (point the DNS of var.domain to it)."
  value       = hcloud_server.a.ipv4_address
}

output "vps_b_ipv4" {
  description = "Public IP of VPS B (no inbound port; SSH only through VPS A)."
  value       = hcloud_server.b.ipv4_address
}
