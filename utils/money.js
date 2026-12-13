// Integer-paise money helpers. ₹1 = 100 paise. Intermediate products use BigInt.

function assertInt(name, value) {
  if (!Number.isSafeInteger(value)) throw new Error(`${name} must be a safe integer, got ${value}`);
}

// round half up of (a * b / d), for non-negative integers
function mulDivRoundHalfUp(a, b, d) {
  assertInt("a", a);
  assertInt("b", b);
  assertInt("d", d);
  if (a < 0 || b < 0 || d <= 0) throw new Error("mulDivRoundHalfUp expects a,b >= 0 and d > 0");
  const A = BigInt(a);
  const B = BigInt(b);
  const D = BigInt(d);
  return Number((A * B * 2n + D) / (D * 2n));
}

// floor of (a * b / d), for non-negative integers
function mulDivFloor(a, b, d) {
  assertInt("a", a);
  assertInt("b", b);
  assertInt("d", d);
  if (a < 0 || b < 0 || d <= 0) throw new Error("mulDivFloor expects a,b >= 0 and d > 0");
  return Number((BigInt(a) * BigInt(b)) / BigInt(d));
}

const RUPEES_RE = /^\d{1,9}(\.\d{1,2})?$/;

// "1500", "1500.5", "1500.50" -> paise. Returns null for anything else
// (negative, more than 2 decimals, non-numeric).
function rupeesToPaise(input) {
  if (input === null || input === undefined) return null;
  const str = String(input).trim();
  if (!RUPEES_RE.test(str)) return null;
  const [whole, frac = ""] = str.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

// 150050 -> "₹1,500.50"; 150000 -> "₹1,500"
function formatPaise(paise) {
  if (!Number.isFinite(paise)) return "₹0";
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  const frac = rest === 0 ? "" : `.${String(rest).padStart(2, "0")}`;
  return `${sign}₹${rupees.toLocaleString("en-IN")}${frac}`;
}

function paiseToRupeesString(paise) {
  if (!Number.isFinite(paise)) return "";
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return rest === 0 ? String(rupees) : `${rupees}.${String(rest).padStart(2, "0")}`;
}

module.exports = {
  mulDivRoundHalfUp,
  mulDivFloor,
  rupeesToPaise,
  formatPaise,
  paiseToRupeesString,
};
