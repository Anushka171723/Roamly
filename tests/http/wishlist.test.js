const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const { createUser, createListing } = require("../helpers/factories");
const { loginAgent, anonAgent } = require("../helpers/auth");
const Wishlist = require("../../models/wishlist");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

test("add is idempotent (including concurrent adds), remove works, lists are private", async () => {
  const host = await createUser();
  const listing = await createListing(host, { title: "Saved place" });
  const me = await createUser();
  const other = await createUser();
  const agent = await loginAgent(app, me);

  assert.strictEqual((await agent.post(`/wishlist/${listing._id}`)).status, 303);
  await Promise.all([agent.post(`/wishlist/${listing._id}`), agent.post(`/wishlist/${listing._id}`)]);
  assert.strictEqual(await Wishlist.countDocuments({ user: me._id }), 1);

  const mine = await agent.get("/wishlist");
  assert.match(mine.text, new RegExp(`data-wishlist-listing="${listing._id}"`));
  const theirs = await (await loginAgent(app, other)).get("/wishlist");
  assert.doesNotMatch(theirs.text, new RegExp(`data-wishlist-listing="${listing._id}"`));

  assert.strictEqual((await agent.post(`/wishlist/${listing._id}?_method=DELETE`)).status, 303);
  assert.strictEqual(await Wishlist.countDocuments({ user: me._id }), 0);
});

test("wishlist routes require login; unknown listings are 404", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const anon = await anonAgent(app);
  for (const res of [await request(app).get("/wishlist"), await anon.post(`/wishlist/${listing._id}`)]) {
    assert.strictEqual(res.status, 302);
    assert.strictEqual(res.headers.location, "/login");
  }
  const agent = await loginAgent(app, await createUser());
  assert.strictEqual((await agent.post("/wishlist/000000000000000000000000")).status, 404);
  assert.strictEqual((await agent.post("/wishlist/nope")).status, 404);
});

test("returnTo only accepts local paths", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const agent = await loginAgent(app, await createUser());
  const res = await agent.post(`/wishlist/${listing._id}`).type("form").send({ returnTo: "//evil.example" });
  assert.strictEqual(res.headers.location, `/listings/${listing._id}`);
});

test("deleting a listing removes its wishlist entries", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const agent = await loginAgent(app, await createUser());
  await agent.post(`/wishlist/${listing._id}`);
  const hostAgent = await loginAgent(app, host);
  await hostAgent.post(`/listings/${listing._id}?_method=DELETE`);
  assert.strictEqual(await Wishlist.countDocuments({ listing: listing._id }), 0);
});

test("listing page shows a save button for logged-in non-owners", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const agent = await loginAgent(app, await createUser());
  const page = await agent.get(`/listings/${listing._id}`);
  assert.match(page.text, new RegExp(`action="/wishlist/${listing._id}"`));
});
