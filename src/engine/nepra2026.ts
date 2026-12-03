import type { Bill, MeterPhase, RuleCheck, TariffCategory } from "@/contracts";
import { TARIFFS, type TariffTable } from "./data";

export interface RuleContext {
  phase: MeterPhase;
  sanctionedLoadKw: number;
  tariffCategory: TariffCategory;
  existingNetMetering: boolean;
  /** Proposed grid-tied PV capacity (kW DC). Omit for a pre-design check. */
  proposedPvKw?: number;
  /** Does the proposed design export to the grid (on-grid / hybrid with export enabled)? */
  exports?: boolean;
  /** Monthly units history for protected-status check. */
  historyUnits?: number[];
}

export function ruleContextFromBill(bill: Bill): RuleContext {
  return {
    phase: bill.phase,
    sanctionedLoadKw: bill.sanctionedLoadKw,
    tariffCategory: bill.tariffCategory,
    existingNetMetering: bill.existingNetMetering,
    historyUnits: bill.history.map((h) => h.units),
  };
}

/** Rs/kWh credited for exported units of a NEW system (legacy NAPPP only applies to untouched pre-2026 systems). */
export function exportRatePkr(tariffs: TariffTable = TARIFFS): number {
  return tariffs.netBilling.naeppPkrPerKwh;
}

/** Max PV kW that can be grid-connected under net billing for this connection. */
export function netBillingCapKw(sanctionedLoadKw: number, tariffs: TariffTable = TARIFFS): number {
  return sanctionedLoadKw * tariffs.netBilling.capacityCapMultipleOfSanctionedLoad;
}

/** True when the connection can legally export under 2026 net billing as-is. */
export function netBillingEligible(ctx: Pick<RuleContext, "phase">, tariffs: TariffTable = TARIFFS): boolean {
  return !tariffs.netBilling.requiresThreePhase || ctx.phase === "three";
}

export function checkRules(ctx: RuleContext, tariffs: TariffTable = TARIFFS): RuleCheck[] {
  const nb = tariffs.netBilling;
  const refs = nb.refs;
  const out: RuleCheck[] = [];
  const exports = ctx.exports ?? true;

  out.push({
    code: "EXPORT_RATE_NAEPP",
    severity: "info",
    message: {
      en: `Exports earn only Rs ${nb.naeppPkrPerKwh}/unit — size for self-use.`,
      ur: `گرڈ کو دی گئی بجلی پر صرف ${nb.naeppPkrPerKwh} روپے فی یونٹ — اپنی ضرورت جتنا سسٹم لگائیں۔`,
    },
    sourceRef: `${refs.netBilling}; ${refs.naepp}`,
  });

  if (ctx.existingNetMetering) {
    out.push({
      code: "LEGACY_NET_METERING_GRANDFATHERED",
      severity: "info",
      message: {
        en: `Your old net-metering deal (Rs ${nb.napppLegacyPkrPerKwh}/unit) stays until expiry — adding capacity can end it.`,
        ur: `پرانا نیٹ میٹرنگ معاہدہ مدت تک برقرار — سسٹم بڑھانے سے ختم ہو سکتا ہے۔`,
      },
      sourceRef: refs.grandfathering,
    });
  }

  if (exports && nb.requiresThreePhase && ctx.phase !== "three") {
    out.push({
      code: "NET_BILLING_THREE_PHASE_REQUIRED",
      severity: ctx.phase === "single" ? "block" : "warn",
      message: {
        en:
          ctx.phase === "single"
            ? "Net billing needs a 3-phase meter; yours is single-phase."
            : "Net billing needs a 3-phase meter — check yours.",
        ur:
          ctx.phase === "single"
            ? "نیٹ بلنگ کے لیے تھری فیز میٹر ضروری ہے؛ آپ کا سنگل فیز ہے۔"
            : "نیٹ بلنگ کے لیے تھری فیز میٹر ضروری ہے — اپنا میٹر چیک کریں۔",
      },
      sourceRef: refs.netBilling,
    });
  }

  if (ctx.proposedPvKw !== undefined && exports) {
    const cap = netBillingCapKw(ctx.sanctionedLoadKw, tariffs);
    if (ctx.proposedPvKw > cap + 1e-9) {
      out.push({
        code: "NET_BILLING_CAP_SANCTIONED_LOAD",
        severity: "block",
        message: {
          en: `${round1(ctx.proposedPvKw)} kW is over your ${round1(cap)} kW net-billing limit.`,
          ur: `${round1(ctx.proposedPvKw)} کلوواٹ آپ کی ${round1(cap)} کلوواٹ حد سے زیادہ ہے۔`,
        },
        sourceRef: refs.netBilling,
      });
      out.push({
        code: "SANCTIONED_LOAD_EXTENSION_NEEDED",
        severity: "warn",
        message: {
          en: `Raise your sanctioned load first, or keep it to ${round1(cap)} kW.`,
          ur: `پہلے منظور شدہ لوڈ بڑھوائیں، یا سسٹم ${round1(cap)} کلوواٹ تک رکھیں۔`,
        },
        sourceRef: refs.netBilling,
      });
    }
    if (ctx.proposedPvKw <= nb.directDiscoApprovalMaxKw) {
      out.push({
        code: "DISCO_DIRECT_APPROVAL_25KW",
        severity: "info",
        message: {
          en: `Up to ${nb.directDiscoApprovalMaxKw} kW is approved by your DISCO directly.`,
          ur: `${nb.directDiscoApprovalMaxKw} کلوواٹ تک منظوری براہِ راست بجلی کمپنی دیتی ہے۔`,
        },
        sourceRef: refs.discoApproval,
      });
    }
  }

  if (ctx.sanctionedLoadKw >= tariffs.residential.touRequiredAtSanctionedLoadKw && ctx.tariffCategory !== "residential_tou") {
    out.push({
      code: "TOU_METER_REQUIRED",
      severity: "warn",
      message: {
        en: `${tariffs.residential.touRequiredAtSanctionedLoadKw} kW+ load usually needs a peak/off-peak meter — ask your DISCO.`,
        ur: `${tariffs.residential.touRequiredAtSanctionedLoadKw} کلوواٹ+ لوڈ پر پیک/آف پیک میٹر لازمی — بجلی کمپنی سے پوچھیں۔`,
      },
      sourceRef: "DISCO tariff terms (residential A-1)",
    });
  }

  const max = tariffs.residential.protectedMaxUnitsFor6Months;
  if (ctx.tariffCategory === "residential_protected" && ctx.historyUnits?.some((u) => u > max * 0.9)) {
    out.push({
      code: "PROTECTED_STATUS_AT_RISK",
      severity: "warn",
      message: {
        en: `Near ${max} units — crossing it once loses protected rates for 6 months.`,
        ur: `یونٹ ${max} کے قریب — حد پار ہوئی تو 6 ماہ پروٹیکٹڈ رعایت ختم۔`,
      },
      sourceRef: "Residential protected-consumer criteria",
    });
  }

  return out;
}

export function hasBlock(rules: RuleCheck[]): boolean {
  return rules.some((r) => r.severity === "block");
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
