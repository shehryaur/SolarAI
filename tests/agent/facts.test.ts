import { describe, expect, it } from "vitest";
import { AgentEvent, type AuditReport, type LookupMarket } from "@/contracts";
import { applyFact, normalisePhase, orderFacts } from "@/agent/facts";
import { newState } from "@/agent/state";
import { toolByName } from "@/agent/tools";
import { runAgent } from "@/agent/orchestrator";
import { MemoryStore } from "@/db";

const fresh = () => newState("t-1", "2026-12-02T10:00:00Z", "en", "gemini");
const noMarket: LookupMarket = async (query) => ({ query, live: false, listings: [], fetchedAt: "2026-12-02T10:00:00Z" });
const run = async (input: object, store = new MemoryStore()) => {
  const out: AgentEvent[] = [];
  for await (const e of runAgent({ input: input as never }, { store, provider: "gemini", llm: null, lookupMarket: noMarket, now: () => new Date("2026-12-02T10:00:00Z") })) out.push(e);
  return out;
};
const done = (ev: AgentEvent[]) => (ev.find((e) => e.type === "done") as { status: string }).status;
const questions = (ev: AgentEvent[]) => (ev.find((e) => e.type === "question") as { questions: { field: string }[] } | undefined)?.questions.map((q) => q.field) ?? [];

describe("phase aliases", () => {
  it.each([
    ["3", "three"], ["3-phase", "three"], ["Three Phase", "three"], ["three_phase", "three"], ["3ph", "three"],
    ["1", "single"], ["1-phase", "single"], ["single-phase", "single"], ["single_phase", "single"],
    ["unknown", "unknown"],
  ])("%s → %s", (input, want) => expect(normalisePhase(input)).toBe(want));
  it("rejects nonsense", () => expect(normalisePhase("purple")).toBeNull());

  it("applyFact accepts an alias", () => {
    const s = fresh();
    expect(applyFact(s, "bill.currentUnits", 400)).toBeNull();
    expect(applyFact(s, "bill.phase", "3-phase")).toBeNull();
    expect(s.bill?.phase).toBe("three");
  });
});

describe("set_facts ordering", () => {
  it("puts bill.currentUnits before other bill fields, keeping the rest in order", () => {
    const f = orderFacts([{ field: "bill.phase" }, { field: "site.city" }, { field: "bill.sanctionedLoadKw" }, { field: "bill.currentUnits" }]);
    expect(f.map((x) => x.field)).toEqual(["bill.currentUnits", "site.city", "bill.phase", "bill.sanctionedLoadKw"]);
  });

  it("one batch with units listed last applies everything", async () => {
    const s = fresh();
    const res = await toolByName("set_facts")!.run(
      { facts: [{ field: "bill.phase", value: "three-phase" }, { field: "bill.sanctionedLoadKw", value: 7 }, { field: "bill.currentUnits", value: 520 }] },
      { state: s, llm: null, images: { bill: [], appliances: [], quote: [], roof: [] } },
    );
    expect(res.ok).toBe(true);
    expect(s.bill).toMatchObject({ currentUnits: 520, phase: "three", sanctionedLoadKw: 7 });
  });
});

describe("typed bill basics (input.bill)", () => {
  it("skips the units / phase / load questions", async () => {
    const ev = await run({ site: { city: "Lahore", location: { lat: 31.52, lng: 74.36 }, loadSheddingHoursPerDay: 2 }, bill: { currentUnits: 450, phase: "three", sanctionedLoadKw: 7 } });
    expect(questions(ev)).toEqual([]);
    expect(done(ev)).toBe("complete");
    const r = (ev.find((e) => e.type === "report") as { report: AuditReport }).report;
    expect(r.bill).toMatchObject({ currentUnits: 450, phase: "three", sanctionedLoadKw: 7 });
  });

  it("phase / load without units wait until the units arrive", async () => {
    const store = new MemoryStore();
    const ev1 = await run({ site: { city: "Lahore", location: { lat: 31.52, lng: 74.36 }, loadSheddingHoursPerDay: 0 }, bill: { phase: "single", sanctionedLoadKw: 4 } }, store);
    expect(questions(ev1)).toEqual(["bill.currentUnits"]);
    const auditId = (ev1[0] as { auditId: string }).auditId;
    const q = (ev1.find((e) => e.type === "question") as { questions: { id: string }[] }).questions[0].id;
    const ev2: AgentEvent[] = [];
    for await (const e of runAgent({ auditId, answers: { [q]: 300 } }, { store, provider: "gemini", llm: null, lookupMarket: noMarket })) ev2.push(e);
    expect(done(ev2)).toBe("complete");
    const r = (ev2.find((e) => e.type === "report") as { report: AuditReport }).report;
    expect(r.bill).toMatchObject({ currentUnits: 300, phase: "single", sanctionedLoadKw: 4 });
  });
});
