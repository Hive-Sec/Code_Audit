terraform {
  required_version = ">= 1.6.0"

  required_providers {
    hcloud = {
      source  = "hetznercloud/hcloud"
      version = "~> 1.49"
    }
  }
}

# O token vem da variável de ambiente HCLOUD_TOKEN; nunca vai para o repositório.
provider "hcloud" {}
