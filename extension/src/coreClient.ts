// Copyright (c) 2026 David Such
//
// This software is released under the MIT License.
// https://opensource.org/licenses/MIT

/** Client for the copyeditor-core JSON-RPC service (newline-delimited, stdio). */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

export class CoreClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  constructor(
    private readonly python: string,
    private readonly cwd: string | undefined,
    private readonly log: (line: string) => void,
  ) {}

  private start(): ChildProcessWithoutNullStreams {
    if (this.child) return this.child;
    const child = spawn(this.python, ["-m", "copyeditor_core", "serve"], { cwd: this.cwd });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.onData(chunk));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => this.log(chunk.trimEnd()));
    const fail = (error: Error) => {
      this.child = null;
      for (const p of this.pending.values()) p.reject(error);
      this.pending.clear();
    };
    child.on("error", fail);
    child.on("exit", (code) => fail(new Error(`copyeditor-core exited with code ${code}`)));
    this.child = child;
    return child;
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let newline: number;
    while ((newline = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      if (!line.trim()) continue;
      let message: { id?: number; result?: unknown; error?: { message: string } };
      try {
        message = JSON.parse(line);
      } catch {
        this.log(`unparseable response: ${line.slice(0, 200)}`);
        continue;
      }
      const pending = message.id != null ? this.pending.get(message.id) : undefined;
      if (!pending) continue;
      this.pending.delete(message.id!);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    }
  }

  request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const child = this.start();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  dispose(): void {
    if (this.child) {
      this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "shutdown" }) + "\n");
      this.child.stdin.end();
      this.child = null;
    }
  }
}
