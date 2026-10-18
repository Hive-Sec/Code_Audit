variable "location" {
  description = "Hetzner location of both VPS (D-07). nbg1 = Nuremberg, Germany (EU)."
  type        = string
  default     = "nbg1"
}

variable "server_type_a" {
  description = "Server type of VPS A (API, Postgres, publisher). Confirm availability and price in the console."
  type        = string
  default     = "cpx22"
}

variable "server_type_b" {
  description = "Server type of VPS B (worker, sandbox, proxy): 4 vCPU and 8 GB. Confirm availability and price in the console."
  type        = string
  default     = "cpx32"
}

variable "image" {
  description = "Base image of both VPS."
  type        = string
  default     = "ubuntu-24.04"
}

variable "admin_ssh_public_keys" {
  description = "Administrator SSH public keys. Key-only access."
  type        = list(string)
}

variable "admin_cidrs" {
  description = "IP ranges allowed to reach SSH on VPS A (bastion)."
  type        = list(string)

  validation {
    condition     = length(var.admin_cidrs) > 0 && !contains(var.admin_cidrs, "0.0.0.0/0") && !contains(var.admin_cidrs, "::/0")
    error_message = "admin_cidrs must not be empty nor open SSH to the whole internet."
  }
}

variable "domain" {
  description = "Public domain of the console and API (VPS A)."
  type        = string
}
