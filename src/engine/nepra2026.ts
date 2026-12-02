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
      en: `New systems are credited Rs ${nb.naeppPkrPerKwh}/unit for exported electricity, while imported units cost the full tariff. Size for self-use, not for export.`,
      ur: `نئے سسٹم کو گرڈ کو دی گئی بجلی پر صرف ${nb.naeppPkrPerKwh} روپے فی یونٹ ملتے ہیں، جبکہ لی گئی بجلی پوری قیمت پر ہے۔ سسٹم اپنی ضرورت کے مطابق بنائیں۔`,
    },
    sourceRef: `${refs.netBilling}; ${refs.naepp}`,
  });

  if (ctx.existingNetMetering) {
    out.push({
      code: "LEGACY_NET_METERING_GRANDFATHERED",
      severity: "info",
      message: {
        en: `Existing net-metering agreement keeps legacy terms (Rs ${nb.napppLegacyPkrPerKwh}/unit) until expiry — a material modification (e.g. adding capacity) can move you to net billing.`,
        ur: `پرانا نیٹ میٹرنگ معاہدہ ختم ہونے تک پرانی شرائط پر رہے گا — سسٹم بڑھانے سے نئی نیٹ بلنگ لاگو ہو سکتی ہے۔`,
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
            ? "Net billing needs a 3-phase connection. On your single-phase meter an on-grid export system cannot be approved until the DISCO converts it to 3-phase."
            : "Meter phase unknown — net billing needs a 3-phase connection. Check the bill or meter.",
        ur:
          ctx.phase === "single"
            ? "نیٹ بلنگ کے لیے تھری فیز کنکشن ضروری ہے۔ سنگل فیز میٹر پر آن گرڈ سسٹم منظور نہیں ہوگا۔"
            : "میٹر کا فیز معلوم نہیں — نیٹ بلنگ کے لیے تھری فیز ضروری ہے۔",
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
          en: `Proposed ${round1(ctx.proposedPvKw)} kW exceeds the net-billing cap of ${round1(cap)} kW (1× sanctioned load of ${round1(ctx.sanctionedLoadKw)} kW).`,
          ur: `مجوزہ ${round1(ctx.proposedPvKw)} کلوواٹ، منظور شدہ لوڈ ${round1(ctx.sanctionedLoadKw)} کلوواٹ کی حد سے زیادہ ہے۔`,
        },
        sourceRef: refs.netBilling,
      });
      out.push({
        code: "SANCTIONED_LOAD_EXTENSION_NEEDED",
        severity: "warn",
        message: {
          en: `To connect ${round1(ctx.proposedPvKw)} kW you must first apply for a sanctioned-load extension, or reduce the system to ${round1(cap)} kW.`,
          ur: `اتنا بڑا سسٹم لگانے کے لیے پہلے منظور شدہ لوڈ بڑھوائیں، یا سسٹم ${round1(cap)} کلوواٹ تک رکھیں۔`,
        },
        sourceRef: refs.netBilling,
      });
    }
    if (ctx.proposedPvKw <= nb.directDiscoApprovalMaxKw) {
      out.push({
        code: "DISCO_DIRECT_APPROVAL_25KW",
        severity: "info",
        message: {
          en: `Systems up to ${nb.directDiscoApprovalMaxKw} kW are approved directly by the DISCO (no NEPRA concurrence).`,
          ur: `${nb.directDiscoApprovalMaxKw} کلوواٹ تک کے سسٹم کی منظوری براہِ راست بجلی کمپنی دیتی ہے۔`,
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
        en: `Sanctioned load ≥${tariffs.residential.touRequiredAtSanctionedLoadKw} kW normally requires a time-of-use (peak/off-peak) meter; your bill shows a different tariff — confirm with the DISCO.`,
        ur: `${tariffs.residential.touRequiredAtSanctionedLoadKw} کلوواٹ یا زیادہ لوڈ پر عام طور پر پیک/آف پیک میٹر لازمی ہوتا ہے — بجلی کمپنی سے تصدیق کریں۔`,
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
        en: `You are close to ${max} units in some months — crossing it once removes protected status for 6 months.`,
        ur: `کچھ مہینوں میں یونٹ ${max} کے قریب ہیں — ایک بار بھی حد پار ہوئی تو 6 ماہ کے لیے پروٹیکٹڈ رعایت ختم ہو جائے گی۔`,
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
