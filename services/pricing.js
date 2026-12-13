// Pricing engine. Pure function of (listing pricing, dates). All money is integer paise.
const config = require("../config/booking");
const { enumerateNights } = require("../utils/dates");
const { mulDivRoundHalfUp } = require("../utils/money");
const { effectivePricing } = require("../utils/listingPricing");

const VERSION = "v1";

// v1: nightly x nights, flat cleaning fee, 15% service fee, no tax yet.
function quote(listing, checkIn, checkOut) {
  const p = effectivePricing(listing);
  const nights = enumerateNights(checkIn, checkOut);
  const lines = nights.map((night) => ({ night, paise: p.nightlyPaise, weekend: false, seasonalBps: 10000 }));
  const nightlySubtotalPaise = lines.reduce((sum, l) => sum + l.paise, 0);
  const lengthDiscountBps = 0;
  const lengthDiscountPaise = 0;
  const nightlyAfterDiscountPaise = nightlySubtotalPaise - lengthDiscountPaise;
  const cleaningFeePaise = p.cleaningFeePaise;
  const serviceFeePaise = mulDivRoundHalfUp(nightlyAfterDiscountPaise, config.SERVICE_FEE_BPS, 10000);
  const taxableBasePaise = nightlyAfterDiscountPaise + cleaningFeePaise + serviceFeePaise;
  const taxRateBps = 0;
  const taxPaise = 0;
  return {
    version: VERSION,
    currency: "INR",
    nights: nights.length,
    nightlyBasePaise: p.nightlyPaise,
    weekendMultiplierBps: 10000,
    seasonalRulesApplied: [],
    lines,
    nightlySubtotalPaise,
    lengthDiscountBps,
    lengthDiscountPaise,
    nightlyAfterDiscountPaise,
    cleaningFeePaise,
    serviceFeeBps: config.SERVICE_FEE_BPS,
    serviceFeePaise,
    taxRateBps,
    taxLabel: "illustrative",
    taxableBasePaise,
    taxPaise,
    totalPaise: taxableBasePaise + taxPaise,
  };
}

module.exports = { quote, VERSION };
