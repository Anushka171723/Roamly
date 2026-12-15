const { isAllowedTimezone } = require("../config/timezones");
// Reads listing pricing in integer paise, tolerating legacy listings that only
// have the old rupee `price` field (no data migration is run).
const config = require("../config/booking");
const { mulDivRoundHalfUp } = require("./money");

function nightlyPaiseOf(listing) {
  const p = listing && listing.pricing && listing.pricing.nightlyPaise;
  if (Number.isSafeInteger(p)) return p;
  if (listing && typeof listing.price === "number" && listing.price >= 0) {
    return Math.round(listing.price * 100);
  }
  return 0;
}

function effectivePricing(listing) {
  const pricing = (listing && listing.pricing) || {};
  const nightlyPaise = nightlyPaiseOf(listing);
  const cleaningFeePaise = Number.isSafeInteger(pricing.cleaningFeePaise)
    ? pricing.cleaningFeePaise
    : mulDivRoundHalfUp(nightlyPaise, config.LEGACY_CLEANING_FEE_BPS, 10000);
  const pick = (v, d) => (Number.isSafeInteger(v) ? v : d);
  return {
    nightlyPaise,
    cleaningFeePaise,
    weekendMultiplierBps: pick(pricing.weekendMultiplierBps, config.DEFAULT_WEEKEND_MULTIPLIER_BPS),
    weeklyDiscountBps: pick(pricing.weeklyDiscountBps, config.DEFAULT_WEEKLY_DISCOUNT_BPS),
    monthlyDiscountBps: pick(pricing.monthlyDiscountBps, config.DEFAULT_MONTHLY_DISCOUNT_BPS),
    seasonalRules: (pricing.seasonalRules || []).map((r) => ({
      label: r.label,
      start: r.start,
      end: r.end,
      multiplierBps: r.multiplierBps,
    })),
  };
}

// Old listings may hold free-text values such as "delhi"; those fall back to the default.
function timezoneOf(listing) {
  const tz = listing && listing.timezone;
  return isAllowedTimezone(tz) ? tz : config.DEFAULT_TIMEZONE;
}

function maxGuestsOf(listing) {
  return (listing && listing.maxGuests) || config.DEFAULT_MAX_GUESTS;
}

module.exports = { nightlyPaiseOf, effectivePricing, timezoneOf, maxGuestsOf };
