import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Exemplo sem manutenção: fora do `bun test tests` padrão. Rodar com
// `bun test examples/vps-hetzner/tests`. Caminhos relativos a examples/vps-hetzner/.
const root = join(import.meta.dir, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

interface Rule {
  description: string;
  protocol: string;
  port: string;
  sources?: string[];
  destinations?: string[];
}
interface Rules {
  vps_a: { inbound: Rule[]; outbound: Rule[] };
  vps_b: { inbound: Rule[]; outbound: Rule[] };
}

const rules = JSON.parse(read("network-rules.json")) as Rules;
const nftB = read("host/nftables-vps-b.conf");
const nftA = read("host/nftables-vps-a.conf");
const tf = read("terraform/main.tf");
const vars = read("terraform/variables.tf");
const cloudB = read("terraform/cloud-init/vps-b.yaml.tftpl");
const cloudA = read("terraform/cloud-init/vps-a.yaml.tftpl");
const sshd = read("host/sshd-hardening.conf");

describe("section 3.3: network rules of the two VPS", () => {
  test("VPS B: no inbound port from the internet; only SSH coming from VPS A", () => {
    const inbound = rules.vps_b.inbound;
    expect(inbound).toHaveLength(1);
    expect(inbound[0]).toMatchObject({ port: "22", sources: ["vps_a"] });
    for (const r of inbound) expect(r.sources).not.toContain("internet");
  });

  test("VPS A: 80 and 443 open, 8443 only from VPS B, 22 only from admin IPs", () => {
    const by = (port: string) =>
      rules.vps_a.inbound
        .filter((r) => r.port === port)
        .flatMap((r) => r.sources ?? []);
    expect(by("443")).toEqual(["internet"]);
    expect(by("80")).toEqual(["internet"]);
    expect(by("8443")).toEqual(["vps_b"]);
    expect(by("22")).toEqual(["admin"]);
    expect(rules.vps_a.inbound.map((r) => r.port).sort()).toEqual([
      "22",
      "443",
      "80",
      "8443",
    ]);
  });

  test("Postgres is never exposed: 5432 is in no rule", () => {
    const all = [
      ...rules.vps_a.inbound,
      ...rules.vps_a.outbound,
      ...rules.vps_b.inbound,
      ...rules.vps_b.outbound,
    ];
    expect(all.some((r) => r.port.includes("5432"))).toBe(false);
  });

  test("VPS B egress is only HTTPS, the runtime API, DNS and NTP", () => {
    const ports = rules.vps_b.outbound
      .map((r) => `${r.protocol}/${r.port}`)
      .sort();
    expect(ports).toEqual([
      "tcp/443",
      "tcp/53",
      "tcp/8443",
      "udp/123",
      "udp/53",
    ]);
  });

  test("every source and destination uses a known symbolic name", () => {
    const known = new Set(["internet", "admin", "vps_a", "vps_b"]);
    for (const side of [rules.vps_a, rules.vps_b]) {
      for (const r of [...side.inbound, ...side.outbound]) {
        for (const s of [...(r.sources ?? []), ...(r.destinations ?? [])]) {
          expect(known.has(s)).toBe(true);
        }
      }
    }
  });
});

describe("nftables on VPS B (RNF-01 to RNF-03)", () => {
  test("input and forward policy is drop", () => {
    expect(nftB).toMatch(/hook input priority filter; policy drop/);
    expect(nftB).toMatch(/hook forward priority filter; policy drop/);
  });

  test("FETCH blocks private ranges, loopback and the 169.254.169.254 metadata address", () => {
    expect(nftB).toContain("169.254.0.0/16");
    for (const range of [
      "10.0.0.0/8",
      "172.16.0.0/12",
      "192.168.0.0/16",
      "127.0.0.0/8",
    ]) {
      expect(nftB).toContain(range);
    }
    const chain =
      nftB.match(/chain fetch_egress \{[\s\S]*?\n {4}\}/)?.[0] ?? "";
    expect(chain.indexOf("$PRIVATE_V4 drop")).toBeGreaterThan(-1);
    expect(chain.indexOf("$PRIVATE_V4 drop")).toBeLessThan(
      chain.indexOf("@github_v4"),
    );
    expect(chain.trim().endsWith("}")).toBe(true);
    expect(chain).toMatch(/\n\s+drop\n/);
  });

  test("the sandbox only reaches the inference proxy on the host", () => {
    const chain =
      nftB.match(/chain sandbox_egress \{[\s\S]*?\n {4}\}/)?.[0] ?? "";
    expect(chain).toContain("tcp dport 8080 accept");
    expect(chain).toMatch(/\n\s+drop\n/);
    expect(chain).not.toContain("443");
  });

  test("the worker only talks to the runtime API on VPS A (8443)", () => {
    const chain =
      nftB.match(/chain worker_egress \{[\s\S]*?\n {4}\}/)?.[0] ?? "";
    expect(chain).toContain("$VPS_A tcp dport 8443 accept");
    expect(chain).toMatch(/\n\s+drop\n/);
  });

  test("each service account has its own egress chain", () => {
    for (const uid of [
      "990 jump fetch_egress",
      "991 jump sandbox_egress",
      "992 jump proxy_egress",
      "993 jump worker_egress",
    ]) {
      expect(nftB).toContain(uid);
    }
  });

  test("the nftables UIDs match the ones created in cloud-init", () => {
    for (const [uid, name] of [
      ["990", "hive-fetch"],
      ["991", "hive-sandbox"],
      ["992", "hive-proxy"],
      ["993", "hive-worker"],
    ] as const) {
      expect(cloudB).toContain(`useradd --system --uid ${uid} `);
      expect(cloudB).toContain(name);
    }
  });

  test("the IP marker is the documentation address that Terraform replaces", () => {
    expect(nftB).toContain("define VPS_A = 192.0.2.1");
    expect(tf).toContain('nft_placeholder = "192.0.2.1"');
  });
});

describe("nftables on VPS A", () => {
  test("input denied by default and only the expected ports", () => {
    expect(nftA).toMatch(/hook input priority filter; policy drop/);
    expect(nftA).toContain("tcp dport { 22, 80, 443, 8443 } accept");
    expect(nftA).not.toContain("5432");
  });
});

describe("admin access and disposal", () => {
  test("SSH by key only, no root and no password", () => {
    expect(sshd).toContain("PasswordAuthentication no");
    expect(sshd).toContain("PermitRootLogin no");
    expect(sshd).toContain("AllowTcpForwarding no");
  });

  test("VPS A (bastion) allows TCP forwarding before the general file", () => {
    expect(cloudA).toContain("50-hive-bastion.conf");
    expect(cloudA).toContain("AllowTcpForwarding yes");
  });

  test("VPS A has delete protection and backups; VPS B is disposable", () => {
    const a =
      tf.match(/resource "hcloud_server" "a" \{[\s\S]*?\n\}/)?.[0] ?? "";
    const b =
      tf.match(/resource "hcloud_server" "b" \{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(a).toContain("delete_protection  = true");
    expect(a).toContain("backups     = true");
    expect(b).not.toContain("delete_protection");
    expect(b).toContain("backups     = false");
  });

  test("admin SSH is never open to the whole internet", () => {
    expect(vars).toContain('contains(var.admin_cidrs, "0.0.0.0/0")');
    expect(vars).toContain('contains(var.admin_cidrs, "::/0")');
  });

  test("the cloud token is not in the repository", () => {
    expect(read("terraform/versions.tf")).toContain("HCLOUD_TOKEN");
    expect(read("../../.gitignore")).toContain("*.tfstate");
    expect(read("../../.gitignore")).toContain("*.tfvars");
  });
});
