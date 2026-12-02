/** Deterministic eval of bill normalisation + cross-check on recorded/synthetic model outputs (evals/bills/cases.json). */
import { describe, expect, it } from "vitest";
import cases from "../../evals/bills/cases.json";
import { billFieldsNeedingConfirmation, completeBill, normaliseBill } from "@/agent/vision";
import { checkBill } from "@/engine/billcheck";

type Case = { name: string; raw: Record<string, unknown>; expect: { needsConfirmation: string[]; referenceLast4?: string; checkStatus?: string[]; historyMonths: number; billNull?: boolean; checkIssueMatches?: string } };

describe("bill eval cases", () => {
  for (const c of cases as Case[]) {
    it(c.name, () => {
      // Same coercions the live path applies (see RawBill in vision.ts) — invalid enums become "unknown".
      const raw = { history: [], existingNetMetering: false, fieldConfidence: {}, unreadableFields: [], notes: [], ...c.raw } as Record<string, unknown>;
      if (!["single", "three", "unknown"].includes(String(raw.phase))) raw.phase = "unknown";
      if (raw.tariffCategory === undefined) raw.tariffCategory = "unknown";
      const x = normaliseBill(raw as never);
      expect(x.bill.history.length).toBe(c.expect.historyMonths);
      expect(billFieldsNeedingConfirmation(x).sort()).toEqual([...c.expect.needsConfirmation].sort());
      if (c.expect.referenceLast4) expect(x.bill.referenceLast4).toBe(c.expect.referenceLast4);
      const bill = completeBill(x.bill);
      if (c.expect.billNull) {
        expect(bill === null || bill.currentUnits === 0 || x.bill.currentUnits === undefined).toBe(true);
        return;
      }
      expect(bill).not.toBeNull();
      const chk = checkBill(bill!);
      if (c.expect.checkStatus) expect(c.expect.checkStatus).toContain(chk.status);
      if (c.expect.checkIssueMatches) expect(chk.issues.join(" ")).toMatch(new RegExp(c.expect.checkIssueMatches));
    });
  }
});
