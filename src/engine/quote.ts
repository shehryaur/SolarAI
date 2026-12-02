import type {
  AuditQuote,
  PriceCategory,
  PriceItem,
  PriceSnapshot,
  Quote,
  QuoteAudit,
  QuoteFinding,
  QuoteLineItem,
} from "@/contracts";

function findPriceItem(snapshot: PriceSnapshot, category: PriceCategory): PriceItem | undefined {
  return snapshot.items.find((item) => item.category === category);
}

function lineItemTotalPkr(item: QuoteLineItem): number | undefined {
  if (typeof item.totalPricePkr === "number") return item.totalPricePkr;
  if (typeof item.unitPricePkr === "number") return item.unitPricePkr * item.quantity;
  return undefined;
}

function isUsedOrBGradeQuote(quote: Quote, item: QuoteLineItem): boolean {
  const grade = (item.spec?.grade ?? "").toLowerCase();
  const raw = `${item.rawText ?? ""} ${quote.rawText ?? ""}`.toLowerCase();
  return (
    grade.includes("used") ||
    grade.includes("b") ||
    raw.includes("used") ||
    raw.includes("b-grade") ||
    raw.includes("b grade") ||
    quote.source === "olx_listing" ||
    quote.source === "fb_marketplace_paste"
  );
}

/**
 * Deterministic safety, component compatibility, B-grade/scam, and price fairness auditor
 * for Pakistani installer quotes, OLX listings, and pasted Facebook Marketplace ads.
 */
export const auditQuote: AuditQuote = (quote, ctx): QuoteAudit => {
  const findings: QuoteFinding[] = [];
  let safetyScore = 100;

  const isMarketplace =
    quote.source === "olx_listing" || quote.source === "fb_marketplace_paste";
  const hasSolarGenerationGear = quote.items.some(
    (i) => i.kind === "panel" || i.kind === "inverter",
  );
  const isFullSystemQuote =
    quote.source === "installer_quote" ||
    (quote.items.some((i) => i.kind === "panel") &&
      quote.items.some((i) => i.kind === "inverter"));

  // 1. Safety hardware checks on installer/full-system quotes
  if (isFullSystemQuote || (quote.source === "installer_quote" && hasSolarGenerationGear)) {
    const hasSpd = quote.items.some((i) => i.kind === "spd");
    const hasDcBreaker = quote.items.some((i) => i.kind === "dc_breaker");
    const hasEarthing = quote.items.some((i) => i.kind === "earthing");
    const hasDcCable = quote.items.some((i) => i.kind === "dc_cable");

    if (!hasSpd) {
      safetyScore -= 25;
      findings.push({
        code: "MISSING_DC_SPD",
        severity: "critical",
        message: {
          en: "Missing DC Surge Protection Device (2P 1000V Type-2 SPD). Grid or lightning surges can destroy inverter MPPT boards.",
          ur: "کوٹیشن میں ڈی سی ایس پی ڈی (سرج پروٹیکشن ڈیوائس) شامل نہیں ہے، جس کے بغیر بجلی کے جھٹکے انورٹر کو خراب کر سکتے ہیں۔",
        },
      });
    }
    if (!hasDcBreaker) {
      safetyScore -= 20;
      findings.push({
        code: "MISSING_DC_BREAKER",
        severity: "critical",
        message: {
          en: "Missing polarized DC circuit breaker (MCB/MCCB). Never allow AC breakers on DC solar strings (arc fire hazard).",
          ur: "پولرائزڈ ڈی سی سرکٹ بریکر شامل نہیں ہے۔ ڈی سی سولر تاروں پر اے سی بریکر لگانا آگ لگنے کا خطرہ ہے۔",
        },
      });
    }
    if (!hasEarthing) {
      safetyScore -= 25;
      findings.push({
        code: "MISSING_EARTHING",
        severity: "critical",
        message: {
          en: "Missing dedicated copper earthing bore (<5 Ohm). SPDs and frame grounding do not protect without real earthing.",
          ur: "کاپر ارتھنگ بورنگ شامل نہیں ہے۔ ارتھنگ کے بغیر ایس پی ڈی اور فریم گراؤنڈنگ کام نہیں کرتے۔",
        },
      });
    }
    if (!hasDcCable) {
      safetyScore -= 10;
      findings.push({
        code: "MISSING_DC_CABLE",
        severity: "warning",
        message: {
          en: "DC solar cable gauge not itemized — insist on 4mm² or 6mm² TUV XLPO UV-resistant tinned copper cable.",
          ur: "ڈی سی سولر کیبل کا سائز درج نہیں ہے۔ کم از کم 4 یا 6 ملی میٹر خالص تانبے کی UV کیبل لگوائیں۔",
        },
      });
    }
  }

  // 2. Aggregate capacities & per-item checks
  let totalPanelKw = 0;
  let totalInverterKw = 0;
  let marketLowSum = 0;
  let marketHighSum = 0;
  let pricedItemsCount = 0;

  const tier1PanelPrice = findPriceItem(ctx.snapshot, "panel_new_tier1");
  const usedPanelPrice = findPriceItem(ctx.snapshot, "panel_used_or_bgrade");
  const onGridInvPrice = findPriceItem(ctx.snapshot, "inverter_on_grid");
  const hybridInvPrice = findPriceItem(ctx.snapshot, "inverter_hybrid");
  const lithiumPrice = findPriceItem(ctx.snapshot, "battery_lithium");
  const tubularPrice = findPriceItem(ctx.snapshot, "battery_tubular");
  const dc6mmPrice = findPriceItem(ctx.snapshot, "dc_cable_6mm");
  const dc4mmPrice = findPriceItem(ctx.snapshot, "dc_cable_4mm");
  const stdStructPrice = findPriceItem(ctx.snapshot, "structure_standard");
  const elevStructPrice = findPriceItem(ctx.snapshot, "structure_elevated");
  const spdPrice = findPriceItem(ctx.snapshot, "spd_dc");
  const dcBreakerPrice = findPriceItem(ctx.snapshot, "dc_breaker");
  const earthingPrice = findPriceItem(ctx.snapshot, "earthing_kit");
  const labourPrice = findPriceItem(ctx.snapshot, "installation_labour");
  const netBillingPrice = findPriceItem(ctx.snapshot, "net_billing_application");

  quote.items.forEach((item, idx) => {
    const itemTotal = lineItemTotalPkr(item);
    const qty = item.quantity;

    if (item.kind === "panel") {
      const watts = item.spec?.watts ?? 585;
      const totalWatts = qty * watts;
      totalPanelKw += totalWatts / 1000;

      if (tier1PanelPrice) {
        const refRange = isUsedOrBGradeQuote(quote, item) && usedPanelPrice ? usedPanelPrice : tier1PanelPrice;
        marketLowSum += totalWatts * refRange.lowPkr;
        marketHighSum += totalWatts * refRange.highPkr;
        pricedItemsCount++;

        if (typeof itemTotal === "number" && totalWatts > 0) {
          const pkrPerWatt = itemTotal / totalWatts;
          if (pkrPerWatt < tier1PanelPrice.lowPkr * 0.7) {
            safetyScore -= 15;
            findings.push({
              code: "PRICE_TOO_LOW_BGRADE",
              severity: "critical",
              itemIndex: idx,
              message: {
                en: `Panel price (~Rs ${Math.round(pkrPerWatt)}/W) is below 70% of Tier-1 floor (Rs ${tier1PanelPrice.lowPkr}/W) — likely B-grade, used, or scam. Verify under-glass serial barcode.`,
                ur: `پینل کی قیمت (~${Math.round(pkrPerWatt)} روپے/واٹ) مارکیٹ ریٹ سے بہت کم ہے۔ بی-گریڈ یا پرانے پینل کا خطرہ ہے؛ شیشے کے اندر موجود سیریل نمبر چیک کریں۔`,
              },
            });
          } else if (!isUsedOrBGradeQuote(quote, item) && pkrPerWatt > tier1PanelPrice.highPkr * 1.2) {
            findings.push({
              code: "PANEL_OVERPRICED",
              severity: "warning",
              itemIndex: idx,
              message: {
                en: `Panel rate (~Rs ${Math.round(pkrPerWatt)}/W) exceeds typical Tier-1 high (Rs ${tier1PanelPrice.highPkr}/W).`,
                ur: `پینل کا ریٹ (~${Math.round(pkrPerWatt)} روپے/واٹ) عام مارکیٹ قیمت سے زیادہ ہے۔`,
              },
            });
          }
        }
      }

      if (isMarketplace && !item.brand && !item.model) {
        safetyScore -= 10;
        findings.push({
          code: "UNVERIFIED_LISTING_SPECS",
          severity: "warning",
          itemIndex: idx,
          message: {
            en: "Marketplace listing omits panel brand/model — ask for glass-embedded barcode photo & Voc/flash-test check before deposit.",
            ur: "اشتہار میں برانڈ یا ماڈل درج نہیں۔ بیعانہ دینے سے پہلے پینل کے اندر کا بارکوڈ اور وولٹیج چیک کریں۔",
          },
        });
      }
    }

    if (item.kind === "inverter") {
      const kw = item.spec?.kw ?? ctx.design?.inverterKw ?? 6;
      const totalKw = qty * kw;
      totalInverterKw += totalKw;

      const raw = `${item.model ?? ""} ${item.rawText ?? ""} ${quote.rawText ?? ""}`.toLowerCase();
      const isHybrid =
        raw.includes("hybrid") ||
        raw.includes("nitrox") ||
        raw.includes("veyron") ||
        ctx.design?.inverterType === "hybrid";
      const ref = isHybrid ? hybridInvPrice : onGridInvPrice;

      if (ref) {
        marketLowSum += totalKw * ref.lowPkr;
        marketHighSum += totalKw * ref.highPkr;
        pricedItemsCount++;

        if (typeof itemTotal === "number" && totalKw > 0) {
          const pkrPerKw = itemTotal / totalKw;
          if (pkrPerKw < ref.lowPkr * 0.65) {
            safetyScore -= 10;
            findings.push({
              code: "SUSPICIOUSLY_LOW_INVERTER_PRICE",
              severity: "warning",
              itemIndex: idx,
              message: {
                en: `Inverter rate (~Rs ${Math.round(pkrPerKw).toLocaleString()}/kW) is far below market floor (Rs ${ref.lowPkr.toLocaleString()}/kW) — check if repaired, clone, or IP21 indoor-only.`,
                ur: "انورٹر کی قیمت مارکیٹ سے غیر معمولی طور پر کم ہے — چیک کریں کہ کہیں مرمت شدہ یا غیر معیاری یونٹ نہ ہو۔",
              },
            });
          } else if (pkrPerKw > ref.highPkr * 1.25) {
            findings.push({
              code: "INVERTER_OVERPRICED",
              severity: "warning",
              itemIndex: idx,
              message: {
                en: `Inverter price (~Rs ${Math.round(pkrPerKw).toLocaleString()}/kW) is noticeably above typical Pakistani dealer range.`,
                ur: "انورٹر کی قیمت عام ڈیلر ریٹ سے کافی زیادہ ہے۔",
              },
            });
          }
        }
      }
    }

    if (item.kind === "battery") {
      const kwh =
        item.spec?.kwh ??
        (item.spec?.ah && item.spec?.volts ? (item.spec.ah * item.spec.volts) / 1000 : 5.12);
      const totalKwh = qty * kwh;
      const raw = `${item.model ?? ""} ${item.rawText ?? ""}`.toLowerCase();
      const isTubular = raw.includes("tubular") || raw.includes("lead") || raw.includes("tx-");
      const ref = isTubular ? tubularPrice : lithiumPrice;

      if (ref) {
        marketLowSum += totalKwh * ref.lowPkr;
        marketHighSum += totalKwh * ref.highPkr;
        pricedItemsCount++;

        if (typeof itemTotal === "number" && totalKwh > 0) {
          const pkrPerKwh = itemTotal / totalKwh;
          if (pkrPerKwh < ref.lowPkr * 0.65) {
            safetyScore -= 10;
            findings.push({
              code: "SUSPICIOUSLY_LOW_BATTERY_PRICE",
              severity: "warning",
              itemIndex: idx,
              message: {
                en: "Battery price is well below market — for used LiFePO4/tubular packs, check cycle count, SOH, and swelling before purchase.",
                ur: "بیٹری کی قیمت مارکیٹ سے بہت کم ہے — پرانی بیٹری کی صحت اور سائیکل ضرور چیک کریں۔",
              },
            });
          }
        }
      }
    }

    if (item.kind === "dc_cable") {
      const mm2 = item.spec?.cableMm2;
      if (typeof mm2 === "number" && mm2 < 4) {
        safetyScore -= 20;
        findings.push({
          code: "CABLE_UNDERSIZED",
          severity: "critical",
          itemIndex: idx,
          message: {
            en: `DC cable is ${mm2}mm² — dangerously undersized for rooftop PV strings (overheating & voltage-drop risk; minimum 4mm², prefer 6mm²).`,
            ur: `${mm2} ملی میٹر ڈی سی کیبل سولر سٹرنگز کے لیے ناکافی اور خطرناک ہے۔ کم از کم 4 یا 6 ملی میٹر کیبل استعمال کریں۔`,
          },
        });
      } else if (mm2 === 4 && (totalInverterKw > 6 || (ctx.design?.pvKw ?? 0) > 6)) {
        safetyScore -= 10;
        findings.push({
          code: "CABLE_4MM_HIGH_CURRENT",
          severity: "warning",
          itemIndex: idx,
          message: {
            en: "4mm² DC cable quoted for >6 kW system — upgrade to 6mm² XLPO tinned copper to cut losses.",
            ur: "6 کلوواٹ سے بڑے سسٹم کے لیے 4mm کی بجائے 6mm تانبے کی ڈی سی کیبل بہتر ہے۔",
          },
        });
      }
      const ref = mm2 === 4 ? dc4mmPrice : dc6mmPrice;
      if (ref) {
        marketLowSum += qty * ref.lowPkr;
        marketHighSum += qty * ref.highPkr;
        pricedItemsCount++;
      }
    }

    if (item.kind === "structure") {
      const raw = `${item.rawText ?? ""} ${item.model ?? ""}`.toLowerCase();
      const elevated = raw.includes("elevated") || raw.includes("girder") || raw.includes("l2") === false && raw.includes("beam");
      const ref = elevated ? elevStructPrice : stdStructPrice;
      const watts = totalPanelKw > 0 ? totalPanelKw * 1000 : (ctx.design?.pvKw ?? 6) * 1000;
      if (ref) {
        marketLowSum += watts * ref.lowPkr;
        marketHighSum += watts * ref.highPkr;
        pricedItemsCount++;
        if (elevated && typeof itemTotal === "number" && watts > 0 && itemTotal / watts < 14) {
          safetyScore -= 10;
          findings.push({
            code: "THIN_ELEVATED_STRUCTURE",
            severity: "warning",
            itemIndex: idx,
            message: {
              en: "Elevated girder structure priced below Rs 14/W — inspect I-beam/C-channel steel gauge and wind bracing carefully.",
              ur: "ایلیویٹڈ گرڈر اسٹرکچر کی قیمت 14 روپے/واٹ سے کم ہے — لوہے کی گیج اور مضبوطی کا معائنہ ضرور کریں۔",
            },
          });
        }
      }
    }

    if (item.kind === "spd" && spdPrice) {
      marketLowSum += qty * spdPrice.lowPkr;
      marketHighSum += qty * spdPrice.highPkr;
      pricedItemsCount++;
    }
    if (item.kind === "dc_breaker" && dcBreakerPrice) {
      marketLowSum += qty * dcBreakerPrice.lowPkr;
      marketHighSum += qty * dcBreakerPrice.highPkr;
      pricedItemsCount++;
    }
    if (item.kind === "earthing" && earthingPrice) {
      marketLowSum += qty * earthingPrice.lowPkr;
      marketHighSum += qty * earthingPrice.highPkr;
      pricedItemsCount++;
    }
    if (item.kind === "installation" && labourPrice) {
      const watts = totalPanelKw > 0 ? totalPanelKw * 1000 : (ctx.design?.pvKw ?? 6) * 1000;
      marketLowSum += watts * labourPrice.lowPkr;
      marketHighSum += watts * labourPrice.highPkr;
      pricedItemsCount++;
    }
    if (item.kind === "net_billing_fee" && netBillingPrice) {
      marketLowSum += netBillingPrice.lowPkr;
      marketHighSum += netBillingPrice.highPkr;
      pricedItemsCount++;
    }
  });

  // 3. DC/AC sizing sanity
  if (totalPanelKw > 0 && totalInverterKw > 0) {
    const ratio = totalPanelKw / totalInverterKw;
    if (ratio > 1.35) {
      safetyScore -= 5;
      findings.push({
        code: "DC_AC_RATIO_HIGH",
        severity: "warning",
        message: {
          en: `Panel capacity (${totalPanelKw.toFixed(1)} kW) exceeds inverter (${totalInverterKw.toFixed(1)} kW) by >35% — check inverter max PV input voltage/current limits.`,
          ur: `پینلز کی طاقت (${totalPanelKw.toFixed(1)} kW) انورٹر سے 35% سے زیادہ ہے — انورٹر کی حد چیک کریں۔`,
        },
      });
    }
  }

  // 4. Design alignment check
  let matchesDesign: boolean | undefined;
  if (ctx.design) {
    matchesDesign = true;
    if (totalPanelKw > 0 && ctx.design.pvKw > 0) {
      const diffRatio = Math.abs(totalPanelKw - ctx.design.pvKw) / ctx.design.pvKw;
      if (diffRatio > 0.25) {
        matchesDesign = false;
        findings.push({
          code: "DESIGN_PV_MISMATCH",
          severity: "warning",
          message: {
            en: `Quoted PV (${totalPanelKw.toFixed(1)} kW) differs by >25% from recommended design (${ctx.design.pvKw.toFixed(1)} kW).`,
            ur: `کوٹیشن میں پینلز (${totalPanelKw.toFixed(1)} kW) تجویز کردہ ڈیزائن (${ctx.design.pvKw.toFixed(1)} kW) سے کافی مختلف ہیں۔`,
          },
        });
      }
    }
    if (totalInverterKw > 0 && ctx.design.inverterKw > 0) {
      const invDiff = Math.abs(totalInverterKw - ctx.design.inverterKw) / ctx.design.inverterKw;
      if (invDiff > 0.35) {
        matchesDesign = false;
        findings.push({
          code: "DESIGN_INVERTER_MISMATCH",
          severity: "warning",
          message: {
            en: `Quoted inverter (${totalInverterKw.toFixed(1)} kW) does not match recommended ${ctx.design.inverterKw.toFixed(1)} kW ${ctx.design.inverterType} design.`,
            ur: `کوٹیشن کا انورٹر تجویز کردہ ${ctx.design.inverterKw.toFixed(1)} kW ڈیزائن سے مطابقت نہیں رکھتا۔`,
          },
        });
      }
    }
  }

  // 5. Fallback market benchmark if quote only has a lump sum & design is known
  if (pricedItemsCount === 0 && ctx.design && ctx.design.pvKw > 0 && tier1PanelPrice) {
    const watts = ctx.design.pvKw * 1000;
    const invRef = ctx.design.inverterType === "hybrid" ? hybridInvPrice : onGridInvPrice;
    const bosLow = 50000;
    const bosHigh = 120000;
    marketLowSum =
      watts * (tier1PanelPrice.lowPkr + (stdStructPrice?.lowPkr ?? 4) + (labourPrice?.lowPkr ?? 3)) +
      ctx.design.inverterKw * (invRef?.lowPkr ?? 18000) +
      ctx.design.batteryKwhNominal * (ctx.design.batteryChemistry === "lithium" ? (lithiumPrice?.lowPkr ?? 35000) : ctx.design.batteryChemistry === "tubular" ? (tubularPrice?.lowPkr ?? 17000) : 0) +
      bosLow;
    marketHighSum =
      watts * (tier1PanelPrice.highPkr + (elevStructPrice?.highPkr ?? 20) + (labourPrice?.highPkr ?? 10)) +
      ctx.design.inverterKw * (invRef?.highPkr ?? 40000) +
      ctx.design.batteryKwhNominal * (ctx.design.batteryChemistry === "lithium" ? (lithiumPrice?.highPkr ?? 65000) : ctx.design.batteryChemistry === "tubular" ? (tubularPrice?.highPkr ?? 28000) : 0) +
      bosHigh;
  }

  const lineTotalSum = quote.items.reduce((acc, item) => acc + (lineItemTotalPkr(item) ?? 0), 0);
  const quotedPkr =
    typeof quote.totalPkr === "number"
      ? quote.totalPkr
      : lineTotalSum > 0
        ? lineTotalSum
        : quote.listing?.pricePkr;

  const marketLowPkr = marketLowSum > 0 ? Math.round(marketLowSum) : undefined;
  const marketHighPkr = marketHighSum > 0 ? Math.round(marketHighSum) : undefined;

  let verdict: QuoteAudit["price"]["verdict"] = "unknown";
  if (typeof quotedPkr === "number" && typeof marketLowPkr === "number" && typeof marketHighPkr === "number") {
    if (quotedPkr < marketLowPkr * 0.78) {
      verdict = "suspiciously_low";
      findings.push({
        code: "TOTAL_PRICE_SUSPICIOUSLY_LOW",
        severity: "warning",
        message: {
          en: `Total price (Rs ${quotedPkr.toLocaleString()}) is >22% below market floor (Rs ${marketLowPkr.toLocaleString()}) — check for omitted safety gear or B-grade stock.`,
          ur: `کل قیمت (${quotedPkr.toLocaleString()} روپے) مارکیٹ کی کم از کم قیمت سے بہت کم ہے — حفاظتی آلات یا پینل کے معیار کی تصدیق کریں۔`,
        },
      });
    } else if (quotedPkr > marketHighPkr * 1.2) {
      verdict = "overpriced";
      findings.push({
        code: "TOTAL_PRICE_OVERPRICED",
        severity: "warning",
        message: {
          en: `Total price (Rs ${quotedPkr.toLocaleString()}) is >20% above typical market ceiling (Rs ${marketHighPkr.toLocaleString()}). Get 2 competing quotes.`,
          ur: `کل قیمت (${quotedPkr.toLocaleString()} روپے) عام مارکیٹ ریٹ سے 20% زیادہ ہے۔ مزید دو ڈیلرز سے کوٹیشن لیں۔`,
        },
      });
    } else {
      verdict = "fair";
    }
  }

  // Also flag FB/OLX text scams
  const rawLower = (quote.rawText ?? "").toLowerCase();
  if (
    isMarketplace &&
    (rawLower.includes("advance") || rawLower.includes("token") || rawLower.includes("easypaisa"))
  ) {
    safetyScore -= 15;
    findings.push({
      code: "MARKETPLACE_ADVANCE_PAYMENT_RISK",
      severity: "critical",
      message: {
        en: "Ad mentions advance/token payment — never send JazzCash/Easypaisa advance for solar panels before physical barcode & multimeter Voc test.",
        ur: "اشتہار میں ایڈوانس ادائیگی کا ذکر ہے۔ پینل کا سیریل نمبر اور وولٹیج چیک کیے بغیر کبھی ایڈوانس رقم نہ بھیجیں۔",
      },
    });
  }

  return {
    findings,
    price: {
      quotedPkr,
      marketLowPkr,
      marketHighPkr,
      verdict,
    },
    safetyScore: Math.max(0, Math.min(100, safetyScore)),
    matchesDesign,
  };
};

function extractLinePricePkr(line: string): number | undefined {
  const lacMatch = line.match(/(\d+(?:\.\d+)?)\s*(?:lac|lakh)/i);
  const rsMatch = line.match(/(?:rs\.?|pkr)\s*([\d,]+(?:\.\d+)?)/i);
  if (rsMatch && !/\/\s*w\b/i.test(line.slice(rsMatch.index ?? 0, (rsMatch.index ?? 0) + rsMatch[0].length + 4))) {
    const val = Number(rsMatch[1].replace(/,/g, ""));
    if (Number.isFinite(val) && val > 0) return val;
  }
  if (lacMatch) {
    const val = Number(lacMatch[1]) * 100_000;
    if (Number.isFinite(val) && val > 0) return val;
  }
  return undefined;
}

/**
 * Pure heuristic parser for pasted Facebook Marketplace / OLX / WhatsApp solar text ads
 * or multi-line installer quotes when running without an image or before LLM extraction.
 */
export function parseQuoteTextBasic(
  rawText: string,
  source: Quote["source"] = "fb_marketplace_paste",
): Quote {
  const text = rawText.trim();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const items: QuoteLineItem[] = [];

  let totalPkr: number | undefined;
  for (const line of lines) {
    if (/\btotal\b/i.test(line)) {
      const t = extractLinePricePkr(line);
      if (t) totalPkr = t;
    }
  }
  if (totalPkr === undefined && lines.length === 1) {
    totalPkr = extractLinePricePkr(text);
  }

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (/^total\b/i.test(lower)) continue;

    const linePrice = extractLinePricePkr(line);

    // Panels
    const panelWattMatch = lower.match(/\b(3\d\d|4\d\d|5\d\d|6\d\d|7\d\d)\s*(?:w|watt|watts)\b/);
    const hasPanelWord =
      lower.includes("panel") ||
      lower.includes("plate") ||
      lower.includes("module") ||
      lower.includes("longi") ||
      lower.includes("jinko") ||
      lower.includes("canadian") ||
      Boolean(panelWattMatch);

    if (hasPanelWord && !lower.includes("inverter")) {
      const watts = panelWattMatch ? Number(panelWattMatch[1]) : 585;
      // Match "10 Longi 550W panels", "18 x 585W ...", "8 pieces ..."
      const qtyMatch =
        lower.match(/\b(\d{1,3})\s*(?:x|pcs|pieces|panels|plates|modules)\b/) ??
        // "Used 10 Longi 550W panels", "Selling 12 Jinko 585W ...": a count followed (within 3 words) by a wattage or panel noun.
        lower.match(/(?:^|[^\d.,/])(\d{1,3})\s+(?:[a-z-]+\s+){0,3}?(?:\d{3,4}\s*w(?:att)?s?\b|panels?\b|plates?\b|modules?\b)/);
      const qty = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;

      const perWattMatch = lower.match(/@\s*(?:rs\.?|pkr)?\s*(\d+(?:\.\d+)?)\s*\/\s*w\b/);
      let itemTotal = linePrice;
      let unitPrice: number | undefined;
      if (perWattMatch) {
        unitPrice = Number(perWattMatch[1]) * watts;
        itemTotal = unitPrice * qty;
      } else if (itemTotal === undefined && lines.length === 1 && !lower.includes("inverter")) {
        itemTotal = totalPkr;
      }

      const brand = lower.includes("longi")
        ? "LONGi"
        : lower.includes("jinko")
          ? "Jinko"
          : lower.includes("canadian")
            ? "Canadian Solar"
            : undefined;

      items.push({
        kind: "panel",
        brand,
        quantity: qty,
        unitPricePkr: unitPrice,
        totalPricePkr: itemTotal,
        spec: {
          watts,
          grade: lower.includes("b-grade") || lower.includes("b grade")
            ? "B"
            : lower.includes("used")
              ? "used"
              : undefined,
        },
        rawText: line.slice(0, 200),
      });
      continue;
    }

    // Inverter
    if (
      lower.includes("inverter") ||
      lower.includes("hybrid") ||
      lower.includes("on-grid") ||
      lower.includes("nitrox") ||
      lower.includes("solis")
    ) {
      const invKwMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*kw\b/);
      items.push({
        kind: "inverter",
        quantity: 1,
        totalPricePkr: linePrice,
        spec: { kw: invKwMatch ? Number(invKwMatch[1]) : 6 },
        rawText: line.slice(0, 200),
      });
      continue;
    }

    // Battery
    if (
      lower.includes("battery") ||
      lower.includes("lithium") ||
      lower.includes("lifepo4") ||
      lower.includes("tubular")
    ) {
      const batKwhMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*kwh\b/);
      items.push({
        kind: "battery",
        quantity: 1,
        totalPricePkr: linePrice,
        spec: { kwh: batKwhMatch ? Number(batKwhMatch[1]) : 5.12 },
        rawText: line.slice(0, 200),
      });
      continue;
    }

    // Safety & BOS
    if (lower.includes("spd") || lower.includes("surge")) {
      items.push({ kind: "spd", quantity: 1, totalPricePkr: linePrice, spec: {} });
    } else if (lower.includes("dc breaker") || lower.includes("dc mcb")) {
      items.push({ kind: "dc_breaker", quantity: 1, totalPricePkr: linePrice, spec: {} });
    } else if (lower.includes("ac breaker")) {
      items.push({ kind: "ac_breaker", quantity: 1, totalPricePkr: linePrice, spec: {} });
    } else if (lower.includes("earth") || lower.includes("grounding")) {
      items.push({ kind: "earthing", quantity: 1, totalPricePkr: linePrice, spec: {} });
    } else if (lower.includes("cable") || lower.includes("wire")) {
      const cableMatch = lower.match(/\b(\d(?:\.\d)?)\s*mm\b/);
      const lenMatch = lower.match(/\b(\d{1,3})\s*m(?:eter|etre|eters|etres)?\b/);
      items.push({
        kind: lower.includes("ac ") ? "ac_cable" : "dc_cable",
        quantity: lenMatch ? Number(lenMatch[1]) : 30,
        totalPricePkr: linePrice,
        spec: { cableMm2: cableMatch ? Number(cableMatch[1]) : 6 },
      });
    } else if (lower.includes("structure") || lower.includes("stand") || lower.includes("girder") || lower.includes("l2")) {
      items.push({ kind: "structure", quantity: 1, totalPricePkr: linePrice, spec: {}, rawText: line.slice(0, 120) });
    } else if (lower.includes("net metering") || lower.includes("net billing") || lower.includes("green meter")) {
      items.push({ kind: "net_billing_fee", quantity: 1, totalPricePkr: linePrice, spec: {} });
    } else if (lower.includes("install") || lower.includes("labour") || lower.includes("wiring")) {
      items.push({ kind: "installation", quantity: 1, totalPricePkr: linePrice, spec: {} });
    }
  }

  return {
    source,
    items,
    totalPkr,
    rawText: text,
  };
}

