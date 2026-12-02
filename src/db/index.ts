/**
 * Persistence. Firestore when a GCP project is configured, otherwise an in-process store
 * (dev/tests). Stores the AuditRecord (what the UI reads) and the AuditState (agent memory).
 * Never stores images or API keys — callers must not put them in either object.
 */
import type { AuditRecord } from "@/contracts";
import type { AuditState } from "@/agent/state";

export interface AuditStore {
  kind: "firestore" | "memory";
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
  const useFirestore = process.env.DB_BACKEND !== "memory" && !!project;
  g.__auditStore = useFirestore ? new FirestoreStore(project as string, process.env.FIRESTORE_DATABASE_ID || undefined) : new MemoryStore();
  if (!useFirestore && (process.env.K_SERVICE || process.env.NODE_ENV === "production")) {
    // Cloud Run does not set GOOGLE_CLOUD_PROJECT: without FIRESTORE_PROJECT_ID audits live in one instance's memory.
    console.warn("[db] Using in-memory audit store in production — set FIRESTORE_PROJECT_ID so audits survive restarts and scale-out.");
  }
  return g.__auditStore;
}

/** Tests only. */
export function setStoreForTests(s: AuditStore | undefined) {
  g.__auditStore = s;
}
export { MemoryStore };
