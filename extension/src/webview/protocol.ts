// Copyright (c) 2026 David Such
//
// This software is released under the MIT License.
// https://opensource.org/licenses/MIT

/** Messages between the extension host and the prose editor webview. */

export interface Issue {
  rule: string;
  severity: "error" | "warning" | "info" | "hint";
  message: string;
  excerpt: string;
  range: { start: { line: number; column: number }; end: { line: number; column: number } };
}

export interface Stats {
  visible: number;
  prose: number;
  readability: number | null;
  band?: { name: string; low: number; high: number; status: "under" | "within" | "over" };
}

export type HostMessage =
  | { type: "load"; text: string }
  | { type: "analysis"; stats: Stats; issues: Issue[] };

export type WebviewMessage = { type: "ready" } | { type: "edit"; text: string };
