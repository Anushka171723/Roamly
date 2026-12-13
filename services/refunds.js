// Refund calculation, purely from the booking's own snapshots (pricing and
// cancellation policy captured at booking time). Refunds round DOWN to the paise,
// so a refund can never exceed what was paid.
const config = require("../config/booking");
const clock = require("../utils/clock");
const { mulDivFloor } = require("../utils/money");
const { daysBetween } = require("../utils/dates");
const { pricingOf } = require("../utils/bookingView");

function zero(base, note) {
  return { ...base, nightlyPaise: 0, cleaningPaise: 0, servicePaise: 0, taxPaise: 0, totalPaise: 0, note };
}

/**
 * @param booking   booking (or plain object) with checkIn, pricing, cancellationPolicy
 * @param role      "guest" | "host" (who cancels)
 * @param today     YYYY-MM-DD in the listing timezone
 * @param wasPaid   false for holds: nothing to refund
 */
function computeRefund(booking, { role, today, wasPaid }) {
  const p = pricingOf(booking);
  const policy = booking.cancellationPolicy || config.DEFAULT_CANCELLATION_POLICY;
  const daysBefore = daysBetween(today, booking.checkIn);
  const base = { computedAt: clock.now(), role, today, daysBefore, policyName: policy.name, tierMinDays: null };

  if (!wasPaid) return zero(base, "Nothing was paid for this hold.");

  if (role === "host") {
    // Host cancellation: the guest gets everything back, service fee included.
    return {
      ...base,
      tierMinDays: "host_full_refund",
      nightlyPaise: p.nightlyAfterDiscountPaise,
      cleaningPaise: p.cleaningFeePaise,
      servicePaise: p.serviceFeePaise,
      taxPaise: p.taxPaise,
      totalPaise: p.totalPaise,
      note: "Host cancelled: full refund including the service fee.",
    };
  }

  const tiers = [...policy.tiers].sort((a, b) => b.minDaysBefore - a.minDaysBefore);
  const tier = tiers.find((t) => daysBefore >= t.minDaysBefore) || { minDaysBefore: null, nightlyBps: 0, cleaningBps: 0 };
  const nightlyPaise = mulDivFloor(p.nightlyAfterDiscountPaise, tier.nightlyBps, 10000);
  const cleaningPaise = mulDivFloor(p.cleaningFeePaise, tier.cleaningBps, 10000);
  const servicePaise = policy.serviceFeeRefundable ? p.serviceFeePaise : 0;
  const taxable = p.taxableBasePaise || 0;
  const taxPaise = taxable === 0 ? 0 : mulDivFloor(p.taxPaise || 0, nightlyPaise + cleaningPaise + servicePaise, taxable);
  return {
    ...base,
    tierMinDays: tier.minDaysBefore,
    nightlyPaise,
    cleaningPaise,
    servicePaise,
    taxPaise,
    totalPaise: nightlyPaise + cleaningPaise + servicePaise + taxPaise,
    note: null,
  };
}

module.exports = { computeRefund };
