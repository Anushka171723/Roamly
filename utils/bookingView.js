// View helpers for bookings, tolerant of legacy (pre-engine) documents that
// stored rupee totals and Date check-ins.
const { toDateStr } = require("./dates");

function raw(b) {
  return (b && b._doc) || b || {};
}

// Pricing snapshot in paise. Legacy bookings get a read-only derived view.
function pricingOf(b) {
  if (b && b.pricing && Number.isInteger(b.pricing.totalPaise)) return b.pricing;
  const r = raw(b);
  const toPaise = (v) => (typeof v === "number" ? Math.round(v * 100) : 0);
  const nights = r.numberOfNights || r.nights || 0;
  const nightly = toPaise(r.nightlyRate) * nights;
  return {
    version: "legacy",
    nights,
    nightlyBasePaise: toPaise(r.nightlyRate),
    nightlySubtotalPaise: nightly,
    lengthDiscountPaise: 0,
    nightlyAfterDiscountPaise: nightly,
    cleaningFeePaise: toPaise(r.cleaningFee),
    serviceFeePaise: toPaise(r.serviceFee),
    taxRateBps: 0,
    taxPaise: 0,
    totalPaise: toPaise(r.totalPrice),
  };
}

function nightsOf(b) {
  return (b && b.nights) || raw(b).numberOfNights || 0;
}

// "2026-12-20" -> "Sun, 20 Dec 2026", formatted in UTC so the server timezone never shifts it.
function formatDate(value) {
  const s = toDateStr(value);
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return "";
  return new Date(`${s}T00:00:00Z`).toLocaleDateString("en-IN", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

const STATUS_LABELS = {
  pending_hold: "On hold",
  confirmed: "Confirmed",
  completed: "Completed",
  expired: "Expired",
  conflict: "Unavailable",
  cancelled: "Cancelled",
  pending: "Pending",
};

function statusLabel(status) {
  return STATUS_LABELS[status] || status;
}

module.exports = { pricingOf, nightsOf, formatDate, statusLabel };
