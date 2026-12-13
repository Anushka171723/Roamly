const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const { createUser, createListing } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Listing = require("../../models/listing");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

function listingForm(agent, url, method, fields) {
  let req = agent[method](url);
  for (const [k, v] of Object.entries(fields)) req = req.field(`listing[${k}]`, v);
  return req.attach("listing[image]", Buffer.from("fake"), "photo.jpg");
}

const base = {
  title: "Paise villa",
  description: "desc",
  location: "Goa",
  country: "India",
  category: "Rooms",
};

test("creating a listing stores integer paise from a rupee amount", async () => {
  const host = await createUser();
  const agent = await loginAgent(app, host);
  const res = await listingForm(agent, "/listings", "post", { ...base, price: "1500.50", maxGuests: "4" });
  assert.strictEqual(res.status, 302);
  const saved = await Listing.findOne({ title: "Paise villa" }).lean();
  assert.strictEqual(saved.pricing.nightlyPaise, 150050);
  assert.ok(Number.isInteger(saved.pricing.nightlyPaise));
  assert.strictEqual(saved.price, undefined);
  assert.strictEqual(saved.maxGuests, 4);
  assert.strictEqual(saved.timezone, "Asia/Kolkata");
});

test("invalid prices and timezones are rejected with 400", async () => {
  const host = await createUser();
  const agent = await loginAgent(app, host);
  for (const price of ["1.234", "-5", "abc"]) {
    const res = await listingForm(agent, "/listings", "post", { ...base, price });
    assert.strictEqual(res.status, 400, `price ${price}`);
  }
  const res = await listingForm(agent, "/listings", "post", { ...base, price: "100", timezone: "Mars/Base" });
  assert.strictEqual(res.status, 400);
  assert.strictEqual(await Listing.countDocuments(), 0);
});

test("editing keeps paise and pages show the same rupee amount", async () => {
  const host = await createUser();
  const agent = await loginAgent(app, host);
  const listing = await createListing(host, { pricing: { nightlyPaise: 120000 } });

  const show = await request(app).get(`/listings/${listing._id}`);
  assert.match(show.text, /₹1,200/);
  const index = await request(app).get("/listings");
  assert.match(index.text, /₹1,200/);

  const edit = await agent.get(`/listings/${listing._id}/edit`);
  assert.match(edit.text, /value="1200"/);

  const res = await listingForm(agent, `/listings/${listing._id}?_method=PUT`, "post", { ...base, price: "999.99" });
  assert.strictEqual(res.status, 302);
  const saved = await Listing.findById(listing._id).lean();
  assert.strictEqual(saved.pricing.nightlyPaise, 99999);
});

test("legacy listings with only a rupee price still render", async () => {
  const host = await createUser();
  const listing = await createListing(host, { pricing: undefined });
  await Listing.collection.updateOne({ _id: listing._id }, { $unset: { pricing: "" }, $set: { price: 2500 } });
  const show = await request(app).get(`/listings/${listing._id}`);
  assert.strictEqual(show.status, 200);
  assert.match(show.text, /₹2,500/);
});
