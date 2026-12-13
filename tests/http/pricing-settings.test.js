const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const { createUser, createListing } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Listing = require("../../models/listing");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

const base = { title: "Villa", description: "d", location: "Goa", country: "India", category: "Rooms", price: "1000" };

function edit(agent, listing, fields) {
  let req = agent.post(`/listings/${listing._id}?_method=PUT`);
  for (const [k, v] of Object.entries(fields)) req = req.field(`listing[${k}]`, v);
  return req;
}

test("valid pricing settings are saved as paise and basis points", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const agent = await loginAgent(app, host);
  const res = await edit(agent, listing, {
    ...base,
    "pricing][cleaningFee": "350.50",
    "pricing][weekendMultiplierPercent": "125",
    "pricing][weeklyDiscountPercent": "12",
    "pricing][monthlyDiscountPercent": "25",
    "pricing][seasonal][0][label": "Diwali",
    "pricing][seasonal][0][start": "2027-10-28",
    "pricing][seasonal][0][end": "2027-11-03",
    "pricing][seasonal][0][multiplierPercent": "150",
    "pricing][seasonal][1][label": "",
    "pricing][seasonal][1][start": "",
    "pricing][seasonal][1][end": "",
    "pricing][seasonal][1][multiplierPercent": "",
  });
  assert.strictEqual(res.status, 302, res.text);
  const saved = await Listing.findById(listing._id).lean();
  assert.strictEqual(saved.pricing.nightlyPaise, 100000);
  assert.strictEqual(saved.pricing.cleaningFeePaise, 35050);
  assert.strictEqual(saved.pricing.weekendMultiplierBps, 12500);
  assert.strictEqual(saved.pricing.weeklyDiscountBps, 1200);
  assert.strictEqual(saved.pricing.monthlyDiscountBps, 2500);
  assert.deepStrictEqual(saved.pricing.seasonalRules, [{ label: "Diwali", start: "2027-10-28", end: "2027-11-03", multiplierBps: 15000 }]);

  const form = await agent.get(`/listings/${listing._id}/edit`);
  assert.match(form.text, /value="350.50"/);
  assert.match(form.text, /value="Diwali"/);
});

test("overlapping rules, out-of-range values and non-integer paise are rejected with 400", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const agent = await loginAgent(app, host);
  const cases = [
    {
      "pricing][seasonal][0][start": "2027-10-01", "pricing][seasonal][0][end": "2027-10-10", "pricing][seasonal][0][multiplierPercent": "120",
      "pricing][seasonal][1][start": "2027-10-09", "pricing][seasonal][1][end": "2027-10-15", "pricing][seasonal][1][multiplierPercent": "130",
    },
    { "pricing][seasonal][0][start": "2027-10-10", "pricing][seasonal][0][end": "2027-10-10", "pricing][seasonal][0][multiplierPercent": "120" },
    { "pricing][seasonal][0][start": "2027-10-01", "pricing][seasonal][0][end": "2027-10-05", "pricing][seasonal][0][multiplierPercent": "400" },
    { "pricing][weekendMultiplierPercent": "20" },
    { "pricing][weeklyDiscountPercent": "60" },
    { "pricing][monthlyDiscountPercent": "12.5" },
    { "pricing][cleaningFee": "1.234" },
  ];
  for (const extra of cases) {
    const res = await edit(agent, listing, { ...base, ...extra });
    assert.strictEqual(res.status, 400, `expected 400 for ${JSON.stringify(extra)}`);
  }
  const saved = await Listing.findById(listing._id).lean();
  assert.deepStrictEqual(saved.pricing.seasonalRules, []);
});

test("adjacent seasonal rules (end == next start) are allowed", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const agent = await loginAgent(app, host);
  const res = await edit(agent, listing, {
    ...base,
    "pricing][seasonal][0][start": "2027-10-01", "pricing][seasonal][0][end": "2027-10-10", "pricing][seasonal][0][multiplierPercent": "120",
    "pricing][seasonal][1][start": "2027-10-10", "pricing][seasonal][1][end": "2027-10-15", "pricing][seasonal][1][multiplierPercent": "130",
  });
  assert.strictEqual(res.status, 302);
  assert.strictEqual((await Listing.findById(listing._id)).pricing.seasonalRules.length, 2);
});
