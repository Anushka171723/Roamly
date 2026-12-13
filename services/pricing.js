// Pricing engine v2. Pure function of (listing pricing, dates). All money is
// integer paise; rates are basis points. One rounding (half up) per night.
const config = require("../config/booking");
const { enumerateNights, dayOfWeek } = require("../utils/dates");
const { mulDivRoundHalfUp } = require("../utils/money");
const { effectivePricing } = require("../utils/listingPricing");

const VERSION = "v2";
const WEEKEND_DAYS = [5, 6]; // Friday and Saturday nights

function seasonalRuleFor(rules, night) {
  return rules.find((r) => r.start <= night && night < r.end) || null; // [start, end)
}

function quote(listing, checkIn, checkOut) {
  const p = effectivePricing(listing);
  const nights = enumerateNights(checkIn, checkOut);
  const applied = new Map();

  const lines = nights.map((night) => {
    const weekend = WEEKEND_DAYS.includes(dayOfWeek(night));
    const weekendBps = weekend ? p.weekendMultiplierBps : 10000;
    const rule = seasonalRuleFor(p.seasonalRules, night);
    const seasonalBps = rule ? rule.multiplierBps : 10000;
    if (rule) applied.set(`${rule.start}|${rule.end}`, rule);
    // weekend and seasonal multipliers stack (multiply); round once per night
    const paise = mulDivRoundHalfUp(p.nightlyPaise, weekendBps * seasonalBps, 10000 * 10000);
    return { night, paise, weekend, seasonalBps, seasonalLabel: rule ? rule.label || null : null };
  });

  const nightlySubtotalPaise = lines.reduce((sum, l) => sum + l.paise, 0);
  // Non-stacking length discount: the larger applicable one only.
  const weekly = nights.length >= config.WEEKLY_MIN_NIGHTS ? p.weeklyDiscountBps : 0;
  const monthly = nights.length >= config.MONTHLY_MIN_NIGHTS ? p.monthlyDiscountBps : 0;
  const lengthDiscountBps = Math.max(weekly, monthly);
  const lengthDiscountKind = lengthDiscountBps === 0 ? null : monthly >= weekly && monthly > 0 ? "monthly" : "weekly";
  const lengthDiscountPaise = mulDivRoundHalfUp(nightlySubtotalPaise, lengthDiscountBps, 10000);
  const nightlyAfterDiscountPaise = nightlySubtotalPaise - lengthDiscountPaise;

  const cleaningFeePaise = p.cleaningFeePaise;
  const serviceFeePaise = mulDivRoundHalfUp(nightlyAfterDiscountPaise, config.SERVICE_FEE_BPS, 10000);
  const taxableBasePaise = nightlyAfterDiscountPaise + cleaningFeePaise + serviceFeePaise;
  // Illustrative flat tax for the demo; NOT a GST-compliant calculation.
  const taxRateBps = config.ILLUSTRATIVE_TAX_RATE_BPS;
  const taxPaise = mulDivRoundHalfUp(taxableBasePaise, taxRateBps, 10000);

  return {
    version: VERSION,
    currency: "INR",
    nights: nights.length,
    nightlyBasePaise: p.nightlyPaise,
    weekendMultiplierBps: p.weekendMultiplierBps,
    seasonalRulesApplied: [...applied.values()],
    lines,
    nightlySubtotalPaise,
    lengthDiscountBps,
    lengthDiscountKind,
    lengthDiscountPaise,
    nightlyAfterDiscountPaise,
    cleaningFeePaise,
    serviceFeeBps: config.SERVICE_FEE_BPS,
    serviceFeePaise,
    taxRateBps,
    taxLabel: "illustrative (not GST)",
    taxableBasePaise,
    taxPaise,
    totalPaise: taxableBasePaise + taxPaise,
  };
}

module.exports = { quote, VERSION, seasonalRuleFor };
