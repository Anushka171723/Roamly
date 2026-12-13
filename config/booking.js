// Booking engine constants. Money is integer paise; rates are basis points (10000 = 100%).
module.exports = {
  HOLD_MINUTES: 10,
  MAX_NIGHTS: 30,
  MAX_ADVANCE_DAYS: 365,
  DEFAULT_TIMEZONE: "Asia/Kolkata",
  DEFAULT_MAX_GUESTS: 8,

  SERVICE_FEE_BPS: 1500,
  // Illustrative flat rate for the demo. NOT a GST-compliant calculation.
  ILLUSTRATIVE_TAX_RATE_BPS: 1200,
  // Used only for listings that never set a cleaning fee (matches the old 10% behaviour).
  LEGACY_CLEANING_FEE_BPS: 1000,
  DEFAULT_WEEKEND_MULTIPLIER_BPS: 10000,
  DEFAULT_WEEKLY_DISCOUNT_BPS: 1000, // 10% from 7 nights
  DEFAULT_MONTHLY_DISCOUNT_BPS: 2000, // 20% from 28 nights
  WEEKLY_MIN_NIGHTS: 7,
  MONTHLY_MIN_NIGHTS: 28,
  MAX_NIGHTLY_PAISE: 10000000, // ₹1,00,000

  SWEEP_INTERVAL_MS: 60 * 1000,
  AVAILABILITY_MAX_DAYS: 400,

  DEFAULT_CANCELLATION_POLICY: Object.freeze({
    name: "standard_v1",
    tiers: [
      { minDaysBefore: 7, nightlyBps: 10000, cleaningBps: 10000 },
      { minDaysBefore: 3, nightlyBps: 5000, cleaningBps: 10000 },
      { minDaysBefore: 0, nightlyBps: 0, cleaningBps: 10000 },
    ],
    serviceFeeRefundable: false,
    taxRefund: "proportional",
    hostCancellation: "full_refund",
  }),
};
