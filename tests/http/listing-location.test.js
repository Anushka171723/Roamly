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
const mumbaiIn = (query) => [{ geometry: MUMBAI, countryCode: "in", countryName: "India", placeName: query, relevance: 1 }];

// A small fake world that behaves like Mapbox does: fuzzy prefix matching, an
// optional country filter, candidates without a country, and decoys.
const PLACES = [
  { name: "Mumbai, Maharashtra, India", cc: "in", country: "India", xy: MUMBAI.coordinates, relevance: 1 },
  { name: "Zurich, Switzerland", cc: "ch", country: "Switzerland", xy: [8.54, 47.37], relevance: 1 },
  { name: "Paris, France", cc: "fr", country: "France", xy: [2.35, 48.85], relevance: 1 },
  { name: "Parisutham Nagar, Thanjavur, India", cc: "in", country: "India", xy: [79.1, 10.8], relevance: 1 },
  { name: "Switzerland Road, Ghin Ghin, Australia", cc: "au", country: "Australia", xy: [145.4, -37.1], relevance: 0.6 },
  { name: "Switzerland Road, Douglas", cc: null, country: null, xy: [-4.46, 54.16], relevance: 0.6 },
];
const world = async (query, { countries } = {}) => {
  const first = query.split(",")[0].trim().toLowerCase().split(/\s+/)[0];
  const rest = query.toLowerCase();
  return PLACES.filter((p) => !countries || countries.includes(p.cc))
    .filter((p) => p.name.toLowerCase().split(/[\s,]+/).some((w) => w.startsWith(first)) || rest.includes("switzerland") && p.name.includes("Switzerland Road"))
    .map((p) => ({ geometry: { type: "Point", coordinates: p.xy }, countryCode: p.cc, countryName: p.country, placeName: p.name, relevance: p.relevance }));
};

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
  assert.deepStrictEqual(stubs.geocodeCalls, ["Mumbai"], "the place is searched inside the chosen country first");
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

test("only the top-ranked candidate counts, even if a lower one has the right name", async () => {
  // Real case: for 'Paris' inside India, Mapbox ranks a village first and a
  // neighbourhood called 'Paris Nagar' fifth.
  stubs.setSearch(async (q, { countries } = {}) =>
    countries
      ? [
          { geometry: { type: "Point", coordinates: [79.1, 10.7] }, countryCode: "in", countryName: "India", placeName: "Parisutham Nagar, Thanjavur, India", relevance: 1 },
          { geometry: { type: "Point", coordinates: [73.16, 22.3] }, countryCode: "in", countryName: "India", placeName: "Paris Nagar, Vadodara, India", relevance: 1 },
        ]
      : [{ geometry: { type: "Point", coordinates: [2.35, 48.85] }, countryCode: "fr", countryName: "France", placeName: "Paris, France", relevance: 1 }]
  );
  const agent = await loginAgent(app, await createUser());
  const res = await create(agent, { location: "Paris", country: "India" });
  assert.strictEqual(res.status, 422);
  assert.match(res.text, /appears to be in France, not India/);
  assert.strictEqual(await Listing.countDocuments(), 0);
});

test("real-world fuzziness: fuzzy streets, country-less hits and look-alike names never pass", async () => {
  stubs.setSearch(world);
  const agent = await loginAgent(app, await createUser());

  // Exact bug seen against the real Mapbox: a country-less 'Switzerland Road' hit was accepted.
  const swiss = await create(agent, { location: "mumbai", country: "Switzerland" });
  assert.strictEqual(swiss.status, 422);
  assert.match(swiss.text, /appears to be in India, not Switzerland/);

  // Same place in the right country works, in any letter case.
  assert.strictEqual((await create(agent, { location: "mumbai", country: "India" })).status, 302);

  // City of one country typed with another.
  const zurich = await create(agent, { location: "Zurich", country: "India" });
  assert.strictEqual(zurich.status, 422);
  assert.match(zurich.text, /appears to be in Switzerland, not India/);

  // 'Paris' + India only finds the look-alike village 'Parisutham Nagar': not the same word.
  const paris = await create(agent, { location: "Paris", country: "India" });
  assert.strictEqual(paris.status, 422);
  assert.match(paris.text, /appears to be in France, not India/);

  // Unknown everywhere: plain 'not found'.
  const nowhere = await create(agent, { location: "Qwxzvbnm", country: "India" });
  assert.strictEqual(nowhere.status, 422);
  assert.match(nowhere.text, /find that location/);

  assert.strictEqual(await Listing.countDocuments(), 1, "only the valid listing was saved");
});

test("low-confidence matches are not accepted, and accents/case do not matter for the name check", async () => {
  const { nameMatches } = require("../../services/locationResolver");
  assert.strictEqual(nameMatches("Cancun", "Cancún, Quintana Roo, Mexico"), true);
  assert.strictEqual(nameMatches("florence", "Firenze, Florence, Italy"), true);
  assert.strictEqual(nameMatches("Paris", "Parisutham Nagar, India"), false);
  assert.strictEqual(nameMatches("Serengeti National Park", "Tanzania"), false);
  stubs.setSearch(async (q) => [{ geometry: MUMBAI, countryCode: "in", countryName: "India", placeName: q, relevance: 0.5 }]);
  const agent = await loginAgent(app, await createUser());
  assert.strictEqual((await create(agent, {})).status, 422, "relevance 0.5 is a guess, not a match");
  assert.strictEqual(await Listing.countDocuments(), 0);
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

  stubs.setSearch(async () => [{ geometry: { type: "Point", coordinates: [8.54, 47.37] }, countryCode: "ch", countryName: "Switzerland", placeName: "Zurich, Switzerland", relevance: 1 }]);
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
