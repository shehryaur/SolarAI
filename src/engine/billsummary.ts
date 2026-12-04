/**
 * Plain-language bill read-out: how many units, which months were heaviest, peak vs off-peak
 * (TOU meters only), when to run heavy loads and when not to, and the slab cliff. Pure.
 *
 * Bills only carry monthly totals (and a peak/off-peak split on TOU meters) — there is no
 * hour-by-hour data, so "when" advice comes from the tariff's peak window, not from the bill.
 */
import type { Bill, BillSummary, Msg } from "@/contracts";
import { TARIFFS, type TariffTable } from "./data";
import { effectiveCategory, monthlyBill } from "./tariff";

/** Typical NEPRA/DISCO evening peak windows by month (0 = Jan). DISCOs can shift these slightly. */
const PEAK_WINDOW: string[] = [
  "17:00–21:00", "17:00–21:00", "18:00–22:00", "18:00–22:00", "18:00–22:00", "19:00–23:00",
  "19:00–23:00", "19:00–23:00", "18:00–22:00", "18:00–22:00", "18:00–22:00", "17:00–21:00",
];
export function peakWindowFor(monthIndex: number): string {
  return PEAK_WINDOW[((monthIndex % 12) + 12) % 12];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_UR = ["جنوری", "فروری", "مارچ", "اپریل", "مئی", "جون", "جولائی", "اگست", "ستمبر", "اکتوبر", "نومبر", "دسمبر"];
const mName = (ym: string, ur = false) => (ur ? MONTHS_UR : MONTHS)[Number(ym.slice(5, 7)) - 1] ?? ym;
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined);

export function summarizeBill(bill: Bill, opts: { hasSolar: boolean; monthIndex: number; tariffs?: TariffTable }): BillSummary {
  const tariffs = opts.tariffs ?? TARIFFS;
  // History plus the current month, one entry per calendar month (latest wins), oldest first.
  const byMonth = new Map<string, number>();
  for (const h of bill.history) byMonth.set(h.month, h.units);
  byMonth.set(bill.billingMonth, bill.currentUnits);
  const months = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-13).map(([month, units]) => ({ month, units }));
  const used = months.filter((m) => m.units > 0);
  const highest = used.reduce((a, b) => (b.units > a.units ? b : a), used[0] ?? { month: bill.billingMonth, units: bill.currentUnits });
  const lowest = used.reduce((a, b) => (b.units < a.units ? b : a), used[0] ?? highest);
  const avgUnits = Math.round(mean(used.map((m) => m.units)) ?? bill.currentUnits);

  const inMonths = (idx: number[]) => mean(used.filter((m) => idx.includes(Number(m.month.slice(5, 7)) - 1)).map((m) => m.units));
  const summer = inMonths([5, 6, 7]);
  const winter = inMonths([11, 0, 1]);
  const summerToWinter = summer && winter ? Math.round((summer / winter) * 10) / 10 : undefined;

  const tou =
    bill.peakUnits !== undefined && bill.offPeakUnits !== undefined && bill.peakUnits + bill.offPeakUnits > 0
      ? { peakUnits: bill.peakUnits, offPeakUnits: bill.offPeakUnits, peakShare: Math.round((bill.peakUnits / (bill.peakUnits + bill.offPeakUnits)) * 100) / 100 }
      : undefined;

  // Slab cliff (whole-slab billing): the smallest cut that drops every unit to a cheaper slab.
  const cat = effectiveCategory(bill.tariffCategory);
  const t = tariffs.residential.categories[cat];
  let slab: BillSummary["slab"];
  if (t.billing === "slab_whole" && t.slabs && bill.currentUnits > 0) {
    const i = t.slabs.findIndex((s) => s.upTo === null || bill.currentUnits <= s.upTo);
    const cur = t.slabs[i === -1 ? t.slabs.length - 1 : i];
    const prev = i > 0 ? t.slabs[i - 1] : undefined;
    slab = { ratePkr: cur.rate };
    if (prev && prev.upTo !== null) {
      const cut = Math.ceil(bill.currentUnits - prev.upTo);
      const save = monthlyBill(bill.currentUnits, cat, { tariffs }).totalPkr - monthlyBill(prev.upTo, cat, { tariffs }).totalPkr;
      slab = { ratePkr: cur.rate, lowerRatePkr: prev.rate, unitsToCut: cut, savePkr: Math.max(0, Math.round(save)) };
    }
  }

  const peakWindow = peakWindowFor(opts.monthIndex);
  const best: Msg = opts.hasSolar
    ? { en: "10 am – 3 pm (solar)", ur: "صبح 10 – سہ پہر 3 (سولر)" }
    : tou
      ? { en: "Before 5 pm or after 11 pm", ur: "شام 5 سے پہلے یا رات 11 کے بعد" }
      : { en: "Daytime, spread out", ur: "دن میں، وقفے سے" };
  const avoid: Msg = { en: `${peakWindow} (peak)`, ur: `${peakWindow} (پیک)` };

  const tips: Msg[] = [];
  if (slab?.unitsToCut !== undefined && slab.lowerRatePkr !== undefined && slab.unitsToCut <= 40 && (slab.savePkr ?? 0) > 0) {
    tips.push({
      en: `Use ${slab.unitsToCut} fewer units and every unit drops to Rs ${slab.lowerRatePkr} — about Rs ${fmt(slab.savePkr ?? 0)} less.`,
      ur: `${slab.unitsToCut} یونٹ کم کریں تو ہر یونٹ ${slab.lowerRatePkr} روپے کا — تقریباً ${fmt(slab.savePkr ?? 0)} روپے کم۔`,
    });
  }
  const protectedMax = tariffs.residential.protectedMaxUnitsFor6Months;
  if (cat === "residential_protected" && used.some((m) => m.units > protectedMax * 0.9)) {
    tips.push({ en: `Keep every month under ${protectedMax} units to stay protected.`, ur: `ہر مہینہ ${protectedMax} یونٹ سے کم رکھیں تاکہ رعایت برقرار رہے۔` });
  }
  if (tou && tou.peakShare >= 0.2) {
    tips.push({
      en: `${Math.round(tou.peakShare * 100)}% of units are at peak rate — move ironing, washing, pumping out of ${peakWindow}.`,
      ur: `${Math.round(tou.peakShare * 100)}٪ یونٹ پیک ریٹ پر — استری، دھلائی، موٹر ${peakWindow} میں نہ چلائیں۔`,
    });
  }
  if (summerToWinter && summerToWinter >= 1.6) {
    tips.push({
      en: `Summer is ${summerToWinter}× winter — mostly cooling. AC at 26 °C, fans on.`,
      ur: `گرمیوں میں سردیوں سے ${summerToWinter} گنا — زیادہ تر ٹھنڈک۔ اے سی 26 ڈگری پر۔`,
    });
  }
  if (!opts.hasSolar && !tou && tips.length < 3) {
    tips.push({ en: `Run the water pump and washing machine before evening.`, ur: `موٹر اور واشنگ مشین شام سے پہلے چلائیں۔` });
  }

  return {
    month: bill.billingMonth,
    units: bill.currentUnits,
    amountPkr: bill.amountPayablePkr,
    avgUnits,
    months,
    highest,
    lowest,
    summerToWinter,
    tou,
    slab,
    peakWindow,
    best,
    avoid,
    tips: tips.slice(0, 4),
  };
}

export { mName as billMonthName };
