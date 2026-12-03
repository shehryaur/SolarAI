import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { FileStore } from "@/db";
import { newState } from "@/agent/state";
import type { AuditRecord } from "@/contracts";

const rec = (id: string): AuditRecord => ({ id, createdAt: "2026-12-02T10:00:00Z", updatedAt: "2026-12-02T10:00:00Z", status: "complete", pendingQuestions: [], events: [] });

describe("FileStore", () => {
  it("survives a restart (new instance, same folder)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "solar-db-"));
    const a = new FileStore(dir);
    await a.saveRecord(rec("audit-1"));
    await a.saveState(newState("audit-1", "2026-12-02T10:00:00Z", "en", "gemini"));
    const b = new FileStore(dir);
    expect((await b.getRecord("audit-1"))?.status).toBe("complete");
    expect((await b.getState("audit-1"))?.id).toBe("audit-1");
    expect(await b.getRecord("missing")).toBeNull();
    expect(readdirSync(dir).some((f) => f.endsWith(".tmp"))).toBe(false);
  });

  it("never touches the filesystem for unsafe ids", async () => {
    const store = new FileStore(mkdtempSync(join(tmpdir(), "solar-db-")));
    expect(await store.getRecord("../../etc/passwd")).toBeNull();
    await expect(store.saveRecord(rec("../escape"))).rejects.toThrow(/invalid audit id/);
  });

  it("falls back to memory when the folder can't be written", async () => {
    const blocker = join(mkdtempSync(join(tmpdir(), "solar-db-")), "a-file");
    writeFileSync(blocker, "x"); // a file where the folder should be → mkdir fails
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new FileStore(join(blocker, "data"));
    await store.saveRecord(rec("audit-2"));
    expect((await store.getRecord("audit-2"))?.id).toBe("audit-2");
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
