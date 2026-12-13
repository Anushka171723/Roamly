const { test, afterEach } = require("node:test");
const assert = require("node:assert");
const { computeRefund } = require("../../services/refunds");
const config = require("../../config/booking");
const clock = require("../../utils/clock");
const { cancellability } = require("../../services/bookings");
const { addDays } = require("../../utils/dates");

afterEach(() => clock.reset());

// 3 nights at ₹1,000, cleaning ₹200, service 15% = ₹450, tax 12% of 3650 = ₹438
const pricing = {
  nightlyAfterDiscountPaise: 300000,
  cleaningFeePaise: 20000,
  serviceFeePaise: 45000,
  taxableBasePaise: 365000,
  taxPaise: 43800,
  totalPaise: 408800,
};
const booking = (extra = {}) => ({
  checkIn: "2026-12-20",
  status: "confirmed",
  listingTimezone: "Asia/Kolkata",
  pricing,
  cancellationPolicy: config.DEFAULT_CANCELLATION_POLICY,
  ...extra,
});
const guestRefund = (daysBefore, b = booking()) =>
  computeRefund(b, { role: "guest", today: addDays(b.checkIn, -daysBefore), wasPaid: true });

test("7 days before: 100% nightly + cleaning, no service fee, tax proportional", () => {
  const r = guestRefund(7);
  assert.deepStrictEqual(
    [r.nightlyPaise, r.cleaningPaise, r.servicePaise, r.taxPaise, r.totalPaise],
    [300000, 20000, 0, 38400, 358400]
  );
  assert.strictEqual(r.tierMinDays, 7);
});

test("6 and 3 days before: 50% nightly + 100% cleaning", () => {
  for (const d of [6, 3]) {
    const r = guestRefund(d);
    assert.deepStrictEqual([r.nightlyPaise, r.cleaningPaise, r.servicePaise, r.taxPaise, r.totalPaise], [150000, 20000, 0, 20400, 190400], `d=${d}`);
    assert.strictEqual(r.tierMinDays, 3);
  }
});

test("2 and 1 days before: cleaning only", () => {
  for (const d of [2, 1]) {
    const r = guestRefund(d);
    assert.deepStrictEqual([r.nightlyPaise, r.cleaningPaise, r.servicePaise, r.taxPaise, r.totalPaise], [0, 20000, 0, 2400, 22400], `d=${d}`);
  }
});

test("partial refunds floor to the paise", () => {
  const odd = { ...pricing, nightlyAfterDiscountPaise: 300001, taxableBasePaise: 365001, taxPaise: 43801, totalPaise: 408802 };
  const r = guestRefund(5, booking({ pricing: odd }));
  assert.strictEqual(r.nightlyPaise, 150000); // 150000.5 -> 150000
  assert.strictEqual(r.taxPaise, Math.floor((43801 * 170000) / 365001));
});

test("host cancellation refunds everything including the service fee", () => {
  const r = computeRefund(booking(), { role: "host", today: "2026-12-19", wasPaid: true });
  assert.strictEqual(r.servicePaise, 45000);
  assert.strictEqual(r.totalPaise, 408800);
});

test("cancelling a hold refunds 0 (nothing was paid)", () => {
  const r = computeRefund(booking({ status: "pending_hold" }), { role: "guest", today: "2026-12-10", wasPaid: false });
  assert.strictEqual(r.totalPaise, 0);
});

test("the policy snapshot on the booking is used, not the current config", () => {
  const custom = { name: "strict_v0", tiers: [{ minDaysBefore: 30, nightlyBps: 10000, cleaningBps: 10000 }, { minDaysBefore: 0, nightlyBps: 0, cleaningBps: 0 }], serviceFeeRefundable: false };
  const r = guestRefund(10, booking({ cancellationPolicy: custom }));
  assert.strictEqual(r.totalPaise, 0);
  assert.strictEqual(r.policyName, "strict_v0");
});

test("days-before uses the listing timezone: 23:59 IST vs 00:01 IST", () => {
  const b = booking({ checkIn: "2026-12-20" });
  clock.setNow("2026-12-13T18:29:00Z"); // 23:59 IST on 13th -> 7 days
  assert.strictEqual(cancellability(b).daysBefore, 7);
  clock.setNow("2026-12-13T18:31:00Z"); // 00:01 IST on 14th -> 6 days
  assert.strictEqual(cancellability(b).daysBefore, 6);
  clock.setNow("2026-12-19T18:31:00Z"); // check-in day in IST
  assert.strictEqual(cancellability(b).allowed, false);
});

test("invariant I5: 0 <= refund <= total; guest refunds never include the service fee", () => {
  let seed = 7;
  const rand = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  for (let i = 0; i < 1000; i++) {
    const nightly = rand(30000001);
    const cleaning = rand(500001);
    const service = Math.round(nightly * 0.15);
    const base = nightly + cleaning + service;
    const tax = Math.round(base * 0.12);
    const p = { nightlyAfterDiscountPaise: nightly, cleaningFeePaise: cleaning, serviceFeePaise: service, taxableBasePaise: base, taxPaise: tax, totalPaise: base + tax };
    const r = guestRefund(1 + rand(60), booking({ pricing: p }));
    assert.ok(r.totalPaise >= 0 && r.totalPaise <= p.totalPaise);
    assert.strictEqual(r.servicePaise, 0);
    assert.ok(Number.isSafeInteger(r.totalPaise));
    const h = computeRefund(booking({ pricing: p }), { role: "host", today: "2026-12-19", wasPaid: true });
    assert.strictEqual(h.totalPaise, p.totalPaise);
  }
});
