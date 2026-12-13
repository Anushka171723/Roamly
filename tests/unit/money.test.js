const { test } = require("node:test");
const assert = require("node:assert");
const m = require("../../utils/money");

test("rupeesToPaise converts up to 2 decimals and rejects everything else", () => {
  assert.strictEqual(m.rupeesToPaise("1500"), 150000);
  assert.strictEqual(m.rupeesToPaise("1500.5"), 150050);
  assert.strictEqual(m.rupeesToPaise("1500.05"), 150005);
  assert.strictEqual(m.rupeesToPaise(1200), 120000);
  assert.strictEqual(m.rupeesToPaise("0"), 0);
  for (const bad of ["1.234", "-1", "abc", "", " ", "1e3", "1,500", null, undefined]) {
    assert.strictEqual(m.rupeesToPaise(bad), null, `should reject ${bad}`);
  }
});

test("mulDivRoundHalfUp rounds half up exactly", () => {
  assert.strictEqual(m.mulDivRoundHalfUp(5, 1, 2), 3); // 2.5 -> 3
  assert.strictEqual(m.mulDivRoundHalfUp(3, 1, 2), 2); // 1.5 -> 2
  assert.strictEqual(m.mulDivRoundHalfUp(1, 1, 3), 0); // 0.333 -> 0
  assert.strictEqual(m.mulDivRoundHalfUp(2, 1, 3), 1); // 0.667 -> 1
  assert.strictEqual(m.mulDivRoundHalfUp(100001, 1500, 10000), 15000); // 15000.15
  assert.strictEqual(m.mulDivRoundHalfUp(100003, 5000, 10000), 50002); // 50001.5 -> 50002
  // large values stay exact (BigInt intermediates)
  assert.strictEqual(m.mulDivRoundHalfUp(10000000, 30000 * 30000, 10000 * 10000), 90000000);
});

test("mulDivFloor floors exactly", () => {
  assert.strictEqual(m.mulDivFloor(100003, 5000, 10000), 50001);
  assert.strictEqual(m.mulDivFloor(7, 1, 2), 3);
  assert.strictEqual(m.mulDivFloor(0, 5, 3), 0);
});

test("helpers reject non-integers", () => {
  assert.throws(() => m.mulDivFloor(1.5, 1, 1));
  assert.throws(() => m.mulDivRoundHalfUp(1, 1, 0));
});

test("formatPaise", () => {
  assert.strictEqual(m.formatPaise(150050), "₹1,500.50");
  assert.strictEqual(m.formatPaise(150000), "₹1,500");
  assert.strictEqual(m.formatPaise(12345678), "₹1,23,456.78");
  assert.strictEqual(m.formatPaise(5), "₹0.05");
});

test("paiseToRupeesString round-trips form values", () => {
  assert.strictEqual(m.paiseToRupeesString(150050), "1500.50");
  assert.strictEqual(m.paiseToRupeesString(150000), "1500");
  assert.strictEqual(m.rupeesToPaise(m.paiseToRupeesString(150005)), 150005);
});
