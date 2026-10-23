// Tipos do bundle HiveUI (window.HiveUI), adaptados de project/components/index.d.ts
// do design system HIVE. Mantidos em sincronia manual com bundle.js (KAN-65).
import type React from "react";
import type {
  ButtonHTMLAttributes,
  ComponentType,
  InputHTMLAttributes,
  ReactNode,
} from "react";

export type Severity = "critical" | "high" | "medium" | "low";
export type BadgeTone = Severity | "success" | "neutral";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  leadingIcon?: ReactNode;
}

export interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
}

export interface CardProps {
  title?: string;
  actions?: ReactNode;
  raised?: boolean;
  children?: ReactNode;
  className?: string;
}

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label?: string;
  hint?: string;
  error?: string;
  mono?: boolean;
  id?: string;
}

export interface AlertProps {
  tone?: "info" | "success" | "warning" | "danger";
  title?: string;
  children: ReactNode;
}

export interface CodeBlockProps {
  children: string;
  file?: string;
  startLine?: number;
  highlight?: number;
  masked?: boolean;
}

export interface FindingCardProps {
  severity: Severity;
  title: string;
  id?: string;
  source?: string;
  confidence?: "high" | "medium" | "low";
  file?: string;
  line?: number;
  evidence?: string;
  masked?: boolean;
  impact?: string;
  fix?: string;
  actions?: ReactNode;
}

export interface JobStep {
  label: string;
  status?: "done" | "active" | "pending" | "gate";
}
export interface JobStepsProps {
  steps: JobStep[];
  label?: string;
}

export interface ApprovalGateProps {
  gate?: string;
  title: string;
  approveLabel?: string;
  rejectLabel?: string;
  onApprove?: () => void;
  onReject?: () => void;
  children?: ReactNode;
}

export interface ActivityItem {
  kind: "scan" | "read" | "analysis" | "fix" | "command";
  title: string;
  detail?: string;
  time?: string;
}
export interface ActivityStep {
  label: string;
  status?: "done" | "active" | "pending" | "gate";
  items?: ActivityItem[];
}
export interface ActivityTimelineProps {
  steps: ActivityStep[];
  label?: string;
}

export interface RunLogLine {
  time?: string;
  level?: "info" | "warn" | "error";
  text: string;
}
export interface RunLogProps {
  lines: RunLogLine[];
  title?: string;
  live?: boolean;
}

export interface HiveUIGlobal {
  Button: ComponentType<ButtonProps>;
  Badge: ComponentType<BadgeProps>;
  Card: ComponentType<CardProps>;
  Input: ComponentType<InputProps>;
  Alert: ComponentType<AlertProps>;
  CodeBlock: ComponentType<CodeBlockProps>;
  FindingCard: ComponentType<FindingCardProps>;
  JobSteps: ComponentType<JobStepsProps>;
  ActivityTimeline: ComponentType<ActivityTimelineProps>;
  RunLog: ComponentType<RunLogProps>;
  ApprovalGate: ComponentType<ApprovalGateProps>;
  maskSecret: (value: string, head?: number, tail?: number) => string;
}

declare global {
  interface Window {
    React: typeof React;
    HiveUI: HiveUIGlobal;
  }
}
