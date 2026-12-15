const { test } = require("node:test");
const assert = require("node:assert");
const { buildDocs } = require("../../init/index.js");
const initData = require("../../init/data.js");
const Listing = require("../../models/listing");
const { hasRealLocation } = require("../../utils/geo");
const { isAllowedTimezone } = require("../../config/timezones");
const { codeOf } = require("../../config/countries");
const { timezoneOf } = require("../../utils/listingPricing");

// Rough [minLng, minLat, maxLng, maxLat] boxes. Wide on purpose: they catch a
// point in the wrong country or hemisphere, not a few kilometres of error.
const BOX = {
  "United States": [-125, 24, -66, 50], Italy: [6, 36, 19, 47], Mexico: [-118, 14, -86, 33],
  Switzerland: [5.9, 45.8, 10.6, 47.9], Tanzania: [29, -12, 41, -1], Netherlands: [3.3, 50.7, 7.3, 53.6],
  Fiji: [176, -21, -178 + 360, -12], "United Kingdom": [-8.7, 49.8, 2, 60.9], Indonesia: [95, -11, 141, 6],
  Canada: [-141, 41, -52, 84], Thailand: [97, 5, 106, 21], "United Arab Emirates": [51, 22, 57, 26.5],
  Greece: [19, 34.5, 29.7, 42], "Costa Rica": [-86, 8, -82.5, 11.3], Japan: [122, 24, 146, 46],
  Maldives: [72.5, -1, 74, 7.2],
};

test("every sample listing has real coordinates, never the [0,0] placeholder", () => {
  const docs = buildDocs();
  assert.strictEqual(docs.length, initData.data.length);
  for (const d of docs) {
    assert.ok(hasRealLocation(d.geometry), `${d.title}: ${JSON.stringify(d.geometry)}`);
  }
});

test("coordinates fall inside the sample's own country, and each country is in the form list", () => {
  for (const d of buildDocs()) {
    assert.ok(codeOf(d.country), `${d.country} is missing from config/countries.js`);
    const [minLng, minLat, maxLng, maxLat] = BOX[d.country];
    const [lng, lat] = d.geometry.coordinates;
    assert.ok(lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat, `${d.title}: ${lng},${lat} is outside ${d.country}`);
  }
});

test("timezones are in the allowed list; listings validate against the Listing schema", () => {
  for (const d of buildDocs()) {
    assert.ok(isAllowedTimezone(d.timezone), `${d.title}: ${d.timezone}`);
    assert.strictEqual(new Listing(d).validateSync(), undefined, d.title);
  }
});

test("spot checks: a few known places land where they should", () => {
  const by = Object.fromEntries(buildDocs().map((d) => [d.location, d]));
  const near = (d, lng, lat) => Math.abs(d.geometry.coordinates[0] - lng) < 0.5 && Math.abs(d.geometry.coordinates[1] - lat) < 0.5;
  assert.ok(near(by["Tokyo"], 139.69, 35.69));
  assert.ok(near(by["Amsterdam"], 4.9, 52.37));
  assert.ok(near(by["Dubai"], 55.27, 25.2));
  assert.strictEqual(by["Bali"].timezone, "Asia/Makassar");
});

test("an old listing with a free-text timezone falls back to Asia/Kolkata", () => {
  assert.strictEqual(timezoneOf({ timezone: "delhi" }), "Asia/Kolkata");
  assert.strictEqual(timezoneOf({ timezone: "" }), "Asia/Kolkata");
  assert.strictEqual(timezoneOf({}), "Asia/Kolkata");
  assert.strictEqual(timezoneOf({ timezone: "Europe/Paris" }), "Europe/Paris");
});

test("hasRealLocation rejects missing, malformed, out-of-range and [0,0] points", () => {
  assert.strictEqual(hasRealLocation(undefined), false);
  assert.strictEqual(hasRealLocation({}), false);
  assert.strictEqual(hasRealLocation({ coordinates: [] }), false);
  assert.strictEqual(hasRealLocation({ coordinates: [0, 0] }), false);
  assert.strictEqual(hasRealLocation({ coordinates: ["72.8", "19"] }), false);
  assert.strictEqual(hasRealLocation({ coordinates: [200, 10] }), false);
  assert.strictEqual(hasRealLocation({ coordinates: [72.87, 19.07] }), true);
  assert.strictEqual(hasRealLocation({ coordinates: [0, 51.5] }), true, "the prime meridian alone is not a placeholder");
});
