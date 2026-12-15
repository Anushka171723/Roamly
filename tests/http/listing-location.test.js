const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const stubs = require("../helpers/stubs");
const { createUser, createListing } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Listing = require("../../models/listing");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  stubs.resetSearch();
});

const MUMBAI = { type: "Point", coordinates: [72.8777, 19.076] };
const mumbaiIn = (query) => [{ geometry: MUMBAI, countryCode: "in", countryName: "India", placeName: query }];

const base = { title: "Sea flat", description: "desc", price: "2500", category: "Rooms", maxGuests: "4", timezone: "Asia/Kolkata", location: "Mumbai", country: "India" };

function submit(agent, method, url, fields) {
  let req = agent[method](url);
  for (const [k, v] of Object.entries({ ...base, ...fields })) req = req.field(`listing[${k}]`, v);
  return req.attach("listing[image]", Buffer.from("fake"), "photo.jpg");
}
const create = (agent, fields) => submit(agent, "post", "/listings", fields);
const update = (agent, listing, fields) => submit(agent, "post", `/listings/${listing._id}?_method=PUT`, fields);

test("Mumbai + India geocodes as 'Mumbai, India' and the pin is stored at Mumbai", async () => {
  stubs.setSearch(async (q) => mumbaiIn(q));
  const agent = await loginAgent(app, await createUser());
  const res = await create(agent, {});
  assert.strictEqual(res.status, 302, res.text);
  assert.deepStrictEqual(stubs.geocodeCalls, ["Mumbai, India"]);
  const saved = await Listing.findOne();
  assert.deepStrictEqual(saved.geometry.coordinates, MUMBAI.coordinates);
  assert.strictEqual(saved.timezone, "Asia/Kolkata");
});

test("location 'mumbai' + country Switzerland is rejected with a clear error, nothing saved", async () => {
  // Mapbox finds Mumbai, but in India.
  stubs.setSearch(async (q) => mumbaiIn(q));
  const agent = await loginAgent(app, await createUser());
  const res = await create(agent, { location: "mumbai", country: "Switzerland" });
  assert.strictEqual(res.status, 422);
  assert.match(res.text, /appears to be in India, not Switzerland/);
  assert.match(res.text, /fix the location or the country/);
  assert.match(res.text, /value="mumbai"/, "the host's input is kept in the form");
  assert.strictEqual(await Listing.countDocuments(), 0);
});

test("a place Mapbox cannot find is rejected, never saved as [0,0]", async () => {
  stubs.setSearch(async () => []);
  const agent = await loginAgent(app, await createUser());
  const res = await create(agent, { location: "Qwertyuiop", country: "India" });
  assert.strictEqual(res.status, 422);
  assert.match(res.text, /We couldn(&#39;|')t find that location — check the city and country\./);
  assert.strictEqual(await Listing.countDocuments(), 0);

  // A [0,0] answer from the geocoder is treated as "not found" too.
  stubs.setSearch(async () => [{ geometry: { type: "Point", coordinates: [0, 0] }, countryCode: "in", countryName: "India" }]);
  const zero = await create(agent, {});
  assert.strictEqual(zero.status, 422);
  assert.strictEqual(await Listing.countDocuments(), 0);
});

test("a later candidate in the right country is preferred over a wrong-country first hit", async () => {
  stubs.setSearch(async () => [
    { geometry: { type: "Point", coordinates: [-84.2, 33.7] }, countryCode: "us", countryName: "United States" },
    { geometry: MUMBAI, countryCode: "in", countryName: "India" },
  ]);
  const agent = await loginAgent(app, await createUser());
  assert.strictEqual((await create(agent, {})).status, 302);
  assert.deepStrictEqual((await Listing.findOne()).geometry.coordinates, MUMBAI.coordinates);
});

test("invalid timezone ('delhi') and a country outside the list are rejected server-side", async () => {
  stubs.setSearch(async (q) => mumbaiIn(q));
  const agent = await loginAgent(app, await createUser());
  const tz = await create(agent, { timezone: "delhi" });
  assert.strictEqual(tz.status, 400);
  assert.match(tz.text, /Please choose a timezone from the list/);
  const country = await create(agent, { country: "Narnia" });
  assert.strictEqual(country.status, 400);
  assert.match(country.text, /Please choose a country from the list/);
  assert.strictEqual(await Listing.countDocuments(), 0);
  assert.strictEqual(stubs.geocodeCalls.length, 0, "validation happens before any geocoding");
});

test("the forms offer dropdowns for country and timezone, and keep the CSRF token", async () => {
  const agent = await loginAgent(app, await createUser());
  const page = await agent.get("/listings/new");
  assert.match(page.text, /<select id="country" name="listing\[country\]"/);
  assert.match(page.text, /<select id="timezone" name="listing\[timezone\]"/);
  assert.match(page.text, /<option value="Asia\/Kolkata" selected>/);
  assert.doesNotMatch(page.text, /<input[^>]*listing\[timezone\]/);
  assert.match(page.text, /action="\/listings\?_csrf=[a-f0-9]+"/);
  // No token, no listing.
  const bare = require("supertest").agent(app);
  const res = await bare.post("/listings").field("listing[title]", "x");
  assert.ok([302, 403].includes(res.status), `status ${res.status}`);
  assert.strictEqual(await Listing.countDocuments(), 0);
});

test("edit: an unchanged place is not re-geocoded; a changed country is; a mismatch changes nothing", async () => {
  const host = await createUser();
  const listing = await createListing(host, { location: "Mumbai", country: "India", geometry: MUMBAI });
  const agent = await loginAgent(app, host);

  assert.strictEqual((await update(agent, listing, { title: "Renamed" })).status, 302);
  assert.strictEqual(stubs.geocodeCalls.length, 0, "same place, real point: no geocoding");
  assert.strictEqual((await Listing.findById(listing._id)).title, "Renamed");

  stubs.setSearch(async (q) => mumbaiIn(q)); // still finds Mumbai in India
  const bad = await update(agent, listing, { title: "Hijack", country: "Switzerland" });
  assert.strictEqual(bad.status, 422);
  assert.match(bad.text, /appears to be in India, not Switzerland/);
  assert.match(bad.text, /value="Hijack"/);
  const after = await Listing.findById(listing._id);
  assert.strictEqual(after.title, "Renamed");
  assert.strictEqual(after.country, "India");

  stubs.setSearch(async () => [{ geometry: { type: "Point", coordinates: [8.54, 47.37] }, countryCode: "ch", countryName: "Switzerland" }]);
  assert.strictEqual((await update(agent, listing, { location: "Zurich", country: "Switzerland", timezone: "Europe/Zurich" })).status, 302);
  const moved = await Listing.findById(listing._id);
  assert.deepStrictEqual(moved.geometry.coordinates, [8.54, 47.37]);
  assert.strictEqual(moved.timezone, "Europe/Zurich");
});

test("edit: a legacy listing stored at [0,0] is re-resolved on the next save", async () => {
  const host = await createUser();
  const listing = await createListing(host, { location: "Mumbai", country: "India", geometry: { type: "Point", coordinates: [0, 0] } });
  stubs.setSearch(async (q) => mumbaiIn(q));
  const agent = await loginAgent(app, host);
  assert.strictEqual((await update(agent, listing, {})).status, 302);
  assert.deepStrictEqual((await Listing.findById(listing._id)).geometry.coordinates, MUMBAI.coordinates);
});

test("edit form: a legacy invalid timezone does not crash and shows the default selected", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  // Old data predates validation: write the bad value straight to the collection.
  await Listing.collection.updateOne({ _id: listing._id }, { $set: { timezone: "delhi" } });
  const agent = await loginAgent(app, host);
  const page = await agent.get(`/listings/${listing._id}/edit`);
  assert.strictEqual(page.status, 200);
  assert.match(page.text, /<option value="Asia\/Kolkata" selected>/);
  assert.doesNotMatch(page.text, /value="delhi"/);
  assert.strictEqual((await agent.get(`/listings/${listing._id}`)).status, 200);
});

test("show page: a real pin renders the map; missing or [0,0] shows 'Location map unavailable'", async () => {
  const host = await createUser();
  const real = await createListing(host, { geometry: MUMBAI });
  const zero = await createListing(host, { geometry: { type: "Point", coordinates: [0, 0] } });
  const agent = await loginAgent(app, host);

  const ok = await agent.get(`/listings/${real._id}`);
  assert.match(ok.text, /id="map"/);
  assert.match(ok.text, /src="\/js\/map\.js"/);
  assert.doesNotMatch(ok.text, /Location map unavailable/);

  const none = await agent.get(`/listings/${zero._id}`);
  assert.strictEqual(none.status, 200);
  assert.match(none.text, /Location map unavailable/);
  assert.doesNotMatch(none.text, /id="map"/);
  assert.doesNotMatch(none.text, /src="\/js\/map\.js"/, "map.js would throw without a pin");
});
