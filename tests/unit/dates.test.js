const { test } = require("node:test");
const assert = require("node:assert");
const d = require("../../utils/dates");

test("isValidDateStr accepts real calendar dates only", () => {
  assert.ok(d.isValidDateStr("2028-02-29"));
  assert.ok(d.isValidDateStr("2026-12-31"));
  for (const bad of ["2026-02-30", "2027-02-29", "2026-2-01", "2026-12-1", "", "2026/12/01", "abcd-ef-gh", null, 20261201]) {
    assert.strictEqual(d.isValidDateStr(bad), false, `should reject ${bad}`);
  }
});

test("enumerateNights is [checkIn, checkOut) and crosses year boundaries", () => {
  assert.deepStrictEqual(d.enumerateNights("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01"]);
  assert.deepStrictEqual(d.enumerateNights("2026-12-10", "2026-12-11"), ["2026-12-10"]);
  assert.deepStrictEqual(d.enumerateNights("2026-12-10", "2026-12-10"), []);
  assert.deepStrictEqual(d.enumerateNights("2028-02-28", "2028-03-01"), ["2028-02-28", "2028-02-29"]);
});

test("addDays and daysBetween", () => {
  assert.strictEqual(d.addDays("2026-12-31", 1), "2027-01-01");
  assert.strictEqual(d.addDays("2026-03-01", -1), "2026-02-28");
  assert.strictEqual(d.daysBetween("2026-12-13", "2026-12-20"), 7);
  assert.strictEqual(d.daysBetween("2026-12-20", "2026-12-13"), -7);
});

test("dayOfWeek: 2026-12-18 is a Friday, 2026-12-19 Saturday, 2026-12-20 Sunday", () => {
  assert.strictEqual(d.dayOfWeek("2026-12-18"), 5);
  assert.strictEqual(d.dayOfWeek("2026-12-19"), 6);
  assert.strictEqual(d.dayOfWeek("2026-12-20"), 0);
});

test("todayInTz uses the listing timezone, not UTC", () => {
  // 18:29Z = 23:59 IST on the 13th; 18:31Z = 00:01 IST on the 14th
  assert.strictEqual(d.todayInTz("Asia/Kolkata", new Date("2026-12-13T18:29:00Z")), "2026-12-13");
  assert.strictEqual(d.todayInTz("Asia/Kolkata", new Date("2026-12-13T18:31:00Z")), "2026-12-14");
  assert.strictEqual(d.todayInTz("UTC", new Date("2026-12-13T18:31:00Z")), "2026-12-13");
});

test("results do not depend on the process timezone", () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    assert.strictEqual(d.todayInTz("Asia/Kolkata", new Date("2026-12-13T18:31:00Z")), "2026-12-14");
    assert.deepStrictEqual(d.enumerateNights("2026-12-30", "2027-01-01"), ["2026-12-30", "2026-12-31"]);
    assert.strictEqual(d.dayOfWeek("2026-12-18"), 5);
    process.env.TZ = "Pacific/Kiritimati";
    assert.strictEqual(d.addDays("2026-12-31", 1), "2027-01-01");
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("isValidTimezone", () => {
  assert.ok(d.isValidTimezone("Asia/Kolkata"));
  assert.ok(!d.isValidTimezone("Mars/Base"));
  assert.ok(!d.isValidTimezone(""));
});

test("toDateStr normalises legacy Date values", () => {
  assert.strictEqual(d.toDateStr(new Date("2026-12-20T00:00:00Z")), "2026-12-20");
  assert.strictEqual(d.toDateStr("2026-12-20"), "2026-12-20");
});
