/**
 * Persistence. Firestore when a GCP project is configured; otherwise a local JSON file store in
 * `.solar-ai-data/` (survives dev-server restarts); in-memory under tests or DB_BACKEND=memory. Stores the AuditRecord (what the UI reads) and the AuditState (agent memory).
 * Never stores images or API keys — callers must not put them in either object.
 */
import type { AuditRecord } from "@/contracts";
import type { AuditState } from "@/agent/state";

export interface AuditStore {
  kind: "firestore" | "file" | "memory";
  getRecord(id: string): Promise<AuditRecord | null>;
  saveRecord(rec: AuditRecord): Promise<void>;
  getState(id: string): Promise<AuditState | null>;
  saveState(state: AuditState): Promise<void>;
}

class MemoryStore implements AuditStore {
  kind = "memory" as const;
  private records = new Map<string, string>();
  private states = new Map<string, string>();
  async getRecord(id: string) {
    const v = this.records.get(id);
    return v ? (JSON.parse(v) as AuditRecord) : null;
  }
  async saveRecord(rec: AuditRecord) {
    this.records.set(rec.id, JSON.stringify(rec));
  }
  async getState(id: string) {
    const v = this.states.get(id);
    return v ? (JSON.parse(v) as AuditState) : null;
  }
  async saveState(s: AuditState) {
    this.states.set(s.id, JSON.stringify(s));
  }
}

/** Audit ids are UUIDs (or test ids). Anything else never touches the filesystem. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * One JSON file per audit record / state under `dir`. Writes go to a temp file then rename, so a
 * crash mid-write never leaves a half-written audit. Single-process local use only.
 * Also keeps an in-memory copy: if the disk isn't writable (e.g. a read-only container), it warns
 * once and carries on from memory — never worse than MemoryStore.
 */
class FileStore implements AuditStore {
  kind = "file" as const;
  private mem = new MemoryStore();
  private diskOk = true;
  constructor(private dir: string) {}
  private async path(id: string, part: "record" | "state") {
    if (!SAFE_ID.test(id)) return null;
    const { join } = await import("node:path");
    return join(this.dir, `${id}.${part}.json`);
  }
  private async read<T>(id: string, part: "record" | "state"): Promise<T | null> {
    const cached = (part === "record" ? await this.mem.getRecord(id) : await this.mem.getState(id)) as T | null;
    if (cached || !this.diskOk) return cached;
    const file = await this.path(id, part);
    if (!file) return null;
    const { readFile } = await import("node:fs/promises");
    try {
      return JSON.parse(await readFile(file, "utf8")) as T;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }
  private async write(id: string, part: "record" | "state", value: unknown) {
    const file = await this.path(id, part);
    if (!file) throw new Error("invalid audit id");
    if (part === "record") await this.mem.saveRecord(value as AuditRecord);
    else await this.mem.saveState(value as AuditState);
    if (!this.diskOk) return;
    const { mkdir, writeFile, rename } = await import("node:fs/promises");
    try {
      await mkdir(this.dir, { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmp, JSON.stringify(value), "utf8");
      await rename(tmp, file);
    } catch (e) {
      this.diskOk = false;
      console.warn(`[db] Can't write ${this.dir} (${(e as NodeJS.ErrnoException).code ?? "error"}) — keeping audits in memory only.`);
    }
  }
  getRecord(id: string) {
    return this.read<AuditRecord>(id, "record");
  }
  saveRecord(rec: AuditRecord) {
    return this.write(rec.id, "record", rec);
  }
  getState(id: string) {
    return this.read<AuditState>(id, "state");
  }
  saveState(s: AuditState) {
    return this.write(s.id, "state", s);
  }
}

const COLLECTION = process.env.FIRESTORE_COLLECTION || "audits";

class FirestoreStore implements AuditStore {
  kind = "firestore" as const;
  // Lazy import keeps the client out of tests/dev bundles that don't need it.
  private dbPromise: Promise<import("@google-cloud/firestore").Firestore>;
  constructor(projectId: string, databaseId?: string) {
    this.dbPromise = import("@google-cloud/firestore").then(
      ({ Firestore }) => new Firestore({ projectId, databaseId, ignoreUndefinedProperties: true }),
    );
  }
  private async doc(id: string) {
    return (await this.dbPromise).collection(COLLECTION).doc(id);
  }
  async getRecord(id: string) {
    const snap = await (await this.doc(id)).get();
    const json = snap.exists ? (snap.get("record") as string | undefined) : undefined;
    return json ? (JSON.parse(json) as AuditRecord) : null;
  }
  async saveRecord(rec: AuditRecord) {
    // Stored as a JSON string: avoids Firestore's nested-array and undefined restrictions.
    await (await this.doc(rec.id)).set({ record: trimToLimit(JSON.stringify(rec)), status: rec.status, updatedAt: rec.updatedAt }, { merge: true });
  }
  async getState(id: string) {
    const snap = await (await this.doc(id)).get();
    const json = snap.exists ? (snap.get("state") as string | undefined) : undefined;
    return json ? (JSON.parse(json) as AuditState) : null;
  }
  async saveState(s: AuditState) {
    await (await this.doc(s.id)).set({ state: JSON.stringify(s) }, { merge: true });
  }
}

/** Firestore doc limit is 1 MiB; drop tool outputs from the trace if the record is too big. */
function trimToLimit(json: string): string {
  if (json.length < 900_000) return json;
  const rec = JSON.parse(json) as AuditRecord;
  rec.events = rec.events.map((e) => (e.type === "tool_result" ? { ...e, output: undefined } : e));
  return JSON.stringify(rec);
}

const g = globalThis as unknown as { __auditStore?: AuditStore };

export function getStore(): AuditStore {
  if (g.__auditStore) return g.__auditStore;
  const project = process.env.FIRESTORE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
  const memory = process.env.DB_BACKEND === "memory" || !!process.env.VITEST;
  const useFirestore = !memory && !!project;
  if (useFirestore) g.__auditStore = new FirestoreStore(project as string, process.env.FIRESTORE_DATABASE_ID || undefined);
  else if (memory) g.__auditStore = new MemoryStore();
  else g.__auditStore = new FileStore(process.env.DB_DIR || `${process.cwd()}/.solar-ai-data`);
  if (!useFirestore && process.env.K_SERVICE) {
    // Cloud Run's disk is per-instance and wiped on restart: without FIRESTORE_PROJECT_ID audits don't survive.
    console.warn("[db] No Firestore on Cloud Run — set FIRESTORE_PROJECT_ID so audits survive restarts and scale-out.");
  }
  return g.__auditStore;
}

/** Tests only. */
export function setStoreForTests(s: AuditStore | undefined) {
  g.__auditStore = s;
}
export { FileStore, MemoryStore };
