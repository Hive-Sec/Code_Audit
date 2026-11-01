import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sampleRunningJob } from "../src/mock/job-sample";
import {
  CANONICAL_STEP_LABELS,
  STEP_STATUS_LABEL_PT,
  type StepStatus,
} from "../src/types/job-execution";
import { looksSecret, maskSecret, sanitizeText } from "../src/utils/masking";

// Inicializa o bundle HiveUI da mesma forma que o browser
const root = join(import.meta.dir, "..");
const bundleJsPath = join(root, "public", "vendor", "hive-ui", "bundle.js");
const bundleJsCode = readFileSync(bundleJsPath, "utf8");

interface VNode {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}

const mockWindow: Record<string, unknown> = {
  React: {
    createElement: (
      type: unknown,
      props: unknown,
      ...children: unknown[]
    ): VNode => {
      const p = (
        props ? { ...(props as Record<string, unknown>) } : {}
      ) as Record<string, unknown>;
      if (children.length > 0) {
        p.children = children.length === 1 ? children[0] : children;
      }
      return { type, props: p };
    },
  },
};

new Function("window", bundleJsCode)(mockWindow);
const HiveUI = mockWindow.HiveUI as Record<string, (props: unknown) => VNode>;

describe("KAN-66: Acompanhamento de Job e Etapas em Tempo Real", () => {
  describe("Critério 1: Etapas com estado em palavra (nunca só em cor)", () => {
    test("declara as 5 etapas canônicas na ordem correta", () => {
      expect(CANONICAL_STEP_LABELS).toEqual([
        "Escopo",
        "Varredura",
        "Análise",
        "Correção",
        "Relatório",
      ]);
      const sampleLabels = sampleRunningJob.stages.map((s) => s.label);
      expect(sampleLabels).toEqual([...CANONICAL_STEP_LABELS]);
    });

    test("cada estado possui representação textual em palavra (concluído, em execução, aguardando, aguardando aprovação)", () => {
      const statuses: StepStatus[] = ["done", "active", "pending", "gate"];
      for (const st of statuses) {
        expect(STEP_STATUS_LABEL_PT[st]).toBeDefined();
        expect(typeof STEP_STATUS_LABEL_PT[st]).toBe("string");
        expect(STEP_STATUS_LABEL_PT[st].length).toBeGreaterThan(0);
      }
      expect(STEP_STATUS_LABEL_PT.done).toBe("Concluído");
      expect(STEP_STATUS_LABEL_PT.active).toBe("Em execução");
      expect(STEP_STATUS_LABEL_PT.pending).toBe("Aguardando");
      expect(STEP_STATUS_LABEL_PT.gate).toBe("Aguardando aprovação");
    });

    test("JobSteps do HiveUI renderiza o rótulo de estado em texto no DOM", () => {
      const steps = [
        { label: "Escopo", status: "done" },
        { label: "Varredura", status: "active" },
        { label: "Análise", status: "pending" },
        { label: "Correção", status: "gate" },
      ];
      const vnode = HiveUI.JobSteps({ steps });
      expect(vnode.type).toBe("ol");
      const json = JSON.stringify(vnode);
      // O bundle renderiza as palavras de estado (STATE_LABEL)
      expect(json).toContain("Done");
      expect(json).toContain("Running");
      expect(json).toContain("Waiting");
      expect(json).toContain("Waiting for approval");
    });
  });

  describe("Critério 2: Ações agrupadas com horário e abertura por padrão", () => {
    test("cada etapa agrupa suas ações com horário e tipo reconhecido", () => {
      const stagesWithActions = sampleRunningJob.stages.filter(
        (s) => s.items && s.items.length > 0,
      );
      expect(stagesWithActions.length).toBeGreaterThanOrEqual(2);

      const validKinds = new Set([
        "scan",
        "read",
        "analysis",
        "fix",
        "command",
      ]);
      for (const stage of stagesWithActions) {
        for (const item of stage.items ?? []) {
          expect(validKinds.has(item.kind)).toBe(true);
          expect(item.time).toMatch(/^\d{2}:\d{2}:\d{2}$/);
          expect(item.title.length).toBeGreaterThan(0);
        }
      }
    });

    test("ActivityTimeline abre etapa ativa e em gate por padrão, e concluída fica recolhida", () => {
      const steps = [
        {
          label: "Escopo",
          status: "done",
          items: [{ kind: "scan", title: "Clonagem", time: "10:00:00" }],
        },
        {
          label: "Varredura",
          status: "active",
          items: [{ kind: "scan", title: "Gitleaks", time: "10:01:00" }],
        },
        {
          label: "Correção",
          status: "gate",
          items: [{ kind: "fix", title: "Patch gerado", time: "10:02:00" }],
        },
        {
          label: "Relatório",
          status: "pending",
          items: [],
        },
      ];

      const vnode = HiveUI.ActivityTimeline({ steps });
      expect(vnode.type).toBe("ol");
      const listItems = vnode.props.children as VNode[];
      expect(listItems.length).toBe(4);

      // Etapa 0 (done): recolhida (open: false)
      const details0 = listItems[0].props.children as VNode;
      expect(details0.props.open).toBe(false);

      // Etapa 1 (active): aberta por padrão (open: true)
      const details1 = listItems[1].props.children as VNode;
      expect(details1.props.open).toBe(true);

      // Etapa 2 (gate): aberta por padrão (open: true)
      const details2 = listItems[2].props.children as VNode;
      expect(details2.props.open).toBe(true);
    });
  });

  describe("Critério 3: Log do runner somente leitura com selo Live e níveis", () => {
    test("RunLog exibe selo Live quando live=true e selo Read-only", () => {
      const lines = [
        { time: "10:00:00", level: "info", text: "Iniciando worker" },
        { time: "10:00:05", level: "warn", text: "Alerta de teste" },
        { time: "10:00:10", level: "error", text: "Erro simulado" },
      ];

      const vnodeLive = HiveUI.RunLog({ lines, live: true });
      const jsonLive = JSON.stringify(vnodeLive);
      expect(jsonLive).toContain("Live");
      expect(jsonLive).toContain("Read-only");

      // Níveis exibidos em texto (INFO, WARN, ERR)
      expect(jsonLive).toContain("INFO");
      expect(jsonLive).toContain("WARN");
      expect(jsonLive).toContain("ERR");

      const vnodeStatic = HiveUI.RunLog({ lines, live: false });
      const jsonStatic = JSON.stringify(vnodeStatic);
      expect(jsonStatic).not.toContain("Live");
      expect(jsonStatic).toContain("Read-only");
    });
  });

  describe("Critério 4: Valor de segredo nunca aparece na linha do tempo nem no log (RS-01)", () => {
    test("detecta e mascara tokens com prefixos conhecidos de credenciais", () => {
      const awsKey = "AKIAIOSFODNN7EXAMPLE";
      expect(looksSecret(awsKey)).toBe(true);
      const masked = maskSecret(awsKey);
      expect(masked).toBe("AK***LE");
      expect(masked).not.toContain("IOSFODNN7");
    });

    test("detecta e mascara tokens com alta entropia", () => {
      const highEntropySecret = "p8K9zX2mQvL4wY7tR1nB";
      expect(looksSecret(highEntropySecret)).toBe(true);
      const masked = maskSecret(highEntropySecret);
      expect(masked).not.toBe(highEntropySecret);
      expect(masked).toContain("***");
    });

    test("não mascara palavras comuns nem hashes de commit curtos", () => {
      expect(looksSecret("commit")).toBe(false);
      expect(looksSecret("repository")).toBe(false);
      expect(sanitizeText("commit 22b8926")).toBe("commit 22b8926");
    });

    test("sanitizeText higieniza texto livre de logs e itens de atividade", () => {
      const rawLog = "Found leaked key: AKIAIOSFODNN7EXAMPLE in storage.ts";
      const sanitized = sanitizeText(rawLog);
      expect(sanitized).not.toContain("AKIAIOSFODNN7EXAMPLE");
      expect(sanitized).toContain("AK***LE");
    });

    test("dados de amostra sanitizados garantem que segredos não vazam", () => {
      const tokenRegex = /[A-Za-z0-9+/_=.-]{8,}/g;

      for (const stage of sampleRunningJob.stages) {
        for (const item of stage.items ?? []) {
          const sanitizedTitle = sanitizeText(item.title);
          const sanitizedDetail = item.detail ? sanitizeText(item.detail) : "";
          for (const token of sanitizedTitle.match(tokenRegex) ?? []) {
            expect(looksSecret(token)).toBe(false);
          }
          for (const token of sanitizedDetail.match(tokenRegex) ?? []) {
            expect(looksSecret(token)).toBe(false);
          }
        }
      }

      for (const log of sampleRunningJob.logs) {
        const sanitized = sanitizeText(log.text);
        expect(sanitized).not.toContain("AKIAIOSFODNN7EXAMPLE");
        for (const token of sanitized.match(tokenRegex) ?? []) {
          expect(looksSecret(token)).toBe(false);
        }
      }
    });
  });
});
