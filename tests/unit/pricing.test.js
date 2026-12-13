const { test } = require("node:test");
const assert = require("node:assert");
const { quote } = require("../../services/pricing");
const { addDays } = require("../../utils/dates");

const listing = (pricing = {}) => ({
  pricing: {
    nightlyPaise: 100000,
    cleaningFeePaise: 20000,
    weekendMultiplierBps: 10000,
    weeklyDiscountBps: 1000,
    monthlyDiscountBps: 2000,
    seasonalRules: [],
    ...pricing,
  },
});

test("full breakdown for a 7-night stay with weekend nights", () => {
  // 2026-12-14 (Mon) -> 2026-12-21: Fri 18 and Sat 19 are weekend nights
  const q = quote(listing({ weekendMultiplierBps: 12000 }), "2026-12-14", "2026-12-21");
  assert.strictEqual(q.version, "v2");
  assert.strictEqual(q.nights, 7);
  assert.deepStrictEqual(q.lines.filter((l) => l.weekend).map((l) => l.night), ["2026-12-18", "2026-12-19"]);
  assert.strictEqual(q.nightlySubtotalPaise, 5 * 100000 + 2 * 120000);
  assert.strictEqual(q.lengthDiscountBps, 1000);
  assert.strictEqual(q.lengthDiscountPaise, 74000);
  assert.strictEqual(q.nightlyAfterDiscountPaise, 666000);
  assert.strictEqual(q.cleaningFeePaise, 20000);
  assert.strictEqual(q.serviceFeePaise, 99900); // 15%
  assert.strictEqual(q.taxableBasePaise, 785900);
  assert.strictEqual(q.taxRateBps, 1200); // illustrative 12%
  assert.match(q.taxLabel, /illustrative/);
  assert.strictEqual(q.taxPaise, 94308);
  assert.strictEqual(q.totalPaise, 880208);
});

test("length discount boundaries: 6 none, 7 weekly 10%, 27 weekly, 28 monthly 20% (never 30%)", () => {
  const L = listing();
  assert.strictEqual(quote(L, "2027-01-04", "2027-01-10").lengthDiscountBps, 0); // 6
  assert.strictEqual(quote(L, "2027-01-04", "2027-01-11").lengthDiscountBps, 1000); // 7
  const q27 = quote(L, "2027-01-04", addDays("2027-01-04", 27));
  assert.strictEqual(q27.lengthDiscountBps, 1000);
  assert.strictEqual(q27.lengthDiscountKind, "weekly");
  const q28 = quote(L, "2027-01-04", addDays("2027-01-04", 28));
  assert.strictEqual(q28.lengthDiscountBps, 2000);
  assert.strictEqual(q28.lengthDiscountKind, "monthly");
  assert.strictEqual(q28.lengthDiscountPaise, 560000);
});

test("discounts do not stack: the larger applicable one wins", () => {
  const q = quote(listing({ weeklyDiscountBps: 3000, monthlyDiscountBps: 2000 }), "2027-01-04", addDays("2027-01-04", 28));
  assert.strictEqual(q.lengthDiscountBps, 3000);
  assert.strictEqual(q.lengthDiscountKind, "weekly");
});

test("weekend is Friday and Saturday nights only", () => {
  const q = quote(listing({ weekendMultiplierBps: 15000 }), "2026-12-17", "2026-12-21"); // Thu..Sun
  assert.deepStrictEqual(
    q.lines.map((l) => [l.night, l.paise]),
    [["2026-12-17", 100000], ["2026-12-18", 150000], ["2026-12-19", 150000], ["2026-12-20", 100000]]
  );
});

test("seasonal rule: start night included, end night excluded, and it stacks with weekend", () => {
  const L = listing({
    weekendMultiplierBps: 12000,
    seasonalRules: [{ label: "Christmas", start: "2026-12-24", end: "2026-12-26", multiplierBps: 15000 }],
  });
  const q = quote(L, "2026-12-23", "2026-12-27"); // Wed, Thu, Fri, Sat
  assert.deepStrictEqual(
    q.lines.map((l) => l.paise),
    [100000, 150000, 180000, 120000] // Fri = 1.2 x 1.5; Sat 12-26 is outside [start, end)
  );
  assert.strictEqual(q.seasonalRulesApplied.length, 1);
  assert.strictEqual(q.lines[1].seasonalLabel, "Christmas");
});

test("multipliers round once per night (not after each multiplier)", () => {
  // 3 paise x 1.5 x 1.5 = 6.75 -> 7 (rounding twice would give 4.5 -> 5 -> 7.5 -> 8)
  const L = listing({
    nightlyPaise: 3,
    cleaningFeePaise: 0,
    weekendMultiplierBps: 15000,
    seasonalRules: [{ start: "2026-12-18", end: "2026-12-19", multiplierBps: 15000 }],
  });
  assert.strictEqual(quote(L, "2026-12-18", "2026-12-19").lines[0].paise, 7);
});

test("legacy listings (rupee price only) price from the derived paise values", () => {
  const q = quote({ price: 1500 }, "2026-12-14", "2026-12-15");
  assert.strictEqual(q.nightlySubtotalPaise, 150000);
  assert.strictEqual(q.cleaningFeePaise, 15000); // legacy 10% cleaning
});

test("invariant I4 holds on 1,000 random inputs", () => {
  let seed = 42;
  const rand = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  for (let i = 0; i < 1000; i++) {
    const rules = [];
    if (rand(2)) {
      const start = addDays("2027-01-01", rand(40));
      rules.push({ start, end: addDays(start, 1 + rand(10)), multiplierBps: 5000 + rand(25001) });
    }
    const L = listing({
      nightlyPaise: rand(10000001),
      cleaningFeePaise: rand(500001),
      weekendMultiplierBps: 5000 + rand(25001),
      weeklyDiscountBps: rand(5001),
      monthlyDiscountBps: rand(7001),
      seasonalRules: rules,
    });
    const checkIn = addDays("2027-01-01", rand(30));
    const q = quote(L, checkIn, addDays(checkIn, 1 + rand(30)));
    for (const [k, v] of Object.entries(q)) {
      if (k.endsWith("Paise")) assert.ok(Number.isSafeInteger(v) && v >= 0, `${k}=${v}`);
    }
    assert.strictEqual(q.nightlySubtotalPaise, q.lines.reduce((s, l) => s + l.paise, 0));
    assert.strictEqual(q.nightlyAfterDiscountPaise, q.nightlySubtotalPaise - q.lengthDiscountPaise);
    assert.strictEqual(q.taxableBasePaise, q.nightlyAfterDiscountPaise + q.cleaningFeePaise + q.serviceFeePaise);
    assert.strictEqual(q.totalPaise, q.taxableBasePaise + q.taxPaise);
  }
});
