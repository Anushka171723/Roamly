// Host pricing form -> listing.pricing fields (integer paise / basis points).
const ExpressError = require("./ExpressError");
const { rupeesToPaise } = require("./money");
const { isValidDateStr } = require("./dates");

function isBlank(v) {
  return v === undefined || v === null || v === "";
}

// Validates and returns rules sorted by start. Throws 400 on bad or overlapping rules.
function normaliseSeasonalRules(rules) {
  const sorted = [...rules].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  for (const r of sorted) {
    if (!isValidDateStr(r.start) || !isValidDateStr(r.end) || r.end <= r.start) {
      throw new ExpressError(400, "Each seasonal rule needs a valid start and an end after the start");
    }
    if (!Number.isInteger(r.multiplierBps) || r.multiplierBps < 5000 || r.multiplierBps > 30000) {
      throw new ExpressError(400, "Seasonal multipliers must be between 50% and 300%");
    }
  }
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) {
      throw new ExpressError(400, "Seasonal rules must not overlap");
    }
  }
  return sorted;
}

// Returns a { path: value } map to set on the listing.
function pricingSettingsFromForm(form) {
  if (!form) return {};
  const set = {};
  if (!isBlank(form.cleaningFee)) {
    const paise = rupeesToPaise(form.cleaningFee);
    if (paise === null) throw new ExpressError(400, "Invalid cleaning fee");
    set["pricing.cleaningFeePaise"] = paise;
  }
  if (!isBlank(form.weekendMultiplierPercent)) set["pricing.weekendMultiplierBps"] = Number(form.weekendMultiplierPercent) * 100;
  if (!isBlank(form.weeklyDiscountPercent)) set["pricing.weeklyDiscountBps"] = Number(form.weeklyDiscountPercent) * 100;
  if (!isBlank(form.monthlyDiscountPercent)) set["pricing.monthlyDiscountBps"] = Number(form.monthlyDiscountPercent) * 100;
  if (Array.isArray(form.seasonal)) {
    const rows = form.seasonal.filter((r) => r && !(isBlank(r.start) && isBlank(r.end) && isBlank(r.multiplierPercent)));
    const rules = rows.map((r) => ({
      label: r.label || undefined,
      start: r.start,
      end: r.end,
      multiplierBps: isBlank(r.multiplierPercent) ? NaN : Number(r.multiplierPercent) * 100,
    }));
    set["pricing.seasonalRules"] = normaliseSeasonalRules(rules);
  }
  return set;
}

module.exports = { pricingSettingsFromForm, normaliseSeasonalRules };
