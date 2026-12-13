const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Review = require("../../models/review");
const Listing = require("../../models/listing");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

const review = { "review[rating]": "5", "review[comment]": "Lovely stay" };
const post = (agent, listing) => agent.post(`/listings/${listing._id}/reviews`).type("form").send(review);

test("no booking, a future stay, or the host: 403 and no review", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const stranger = await createUser();
  await createBooking(listing, guest, { checkIn: "2026-12-12", checkOut: "2026-12-15" }); // confirmed, not finished

  assert.strictEqual((await post(await loginAgent(app, stranger), listing)).status, 403);
  assert.strictEqual((await post(await loginAgent(app, guest), listing)).status, 403);
  assert.strictEqual((await post(await loginAgent(app, host), listing)).status, 403);
  assert.strictEqual(await Review.countDocuments(), 0);

  // the form is hidden from ineligible users
  const page = await (await loginAgent(app, guest)).get(`/listings/${listing._id}`);
  assert.doesNotMatch(page.text, /Leave a Review/);
});

test("a completed stay (including one completed lazily) may review once per booking", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const stay = await createBooking(listing, guest, { checkIn: "2026-12-12", checkOut: "2026-12-14" });
  const agent = await loginAgent(app, guest);
  assert.strictEqual((await post(agent, listing)).status, 403);

  clock.setNow("2026-12-14T06:00:00Z"); // checkout day: completion derived on read
  const page = await agent.get(`/listings/${listing._id}`);
  assert.match(page.text, /Leave a Review/);
  const ok = await post(agent, listing);
  assert.strictEqual(ok.status, 302);
  const saved = await Review.findOne();
  assert.ok(saved.booking.equals(stay._id));
  assert.ok(saved.listing.equals(listing._id));
  assert.ok((await Listing.findById(listing._id)).reviews.some((r) => r.equals(saved._id)));

  assert.strictEqual((await post(agent, listing)).status, 403, "second review for the same booking");
  assert.strictEqual(await Review.countDocuments(), 1);
});

test("concurrent review posts for one booking create exactly one review", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  await createBooking(listing, guest, { checkIn: "2026-12-01", checkOut: "2026-12-03", status: "completed" });
  const agent = await loginAgent(app, guest);
  const results = await Promise.all(Array.from({ length: 5 }, () => post(agent, listing)));
  assert.strictEqual(results.filter((r) => r.status === 302).length, 1, results.map((r) => r.status).join(","));
  assert.strictEqual(await Review.countDocuments(), 1);
});

test("two completed stays allow two reviews", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  await createBooking(listing, guest, { checkIn: "2026-11-01", checkOut: "2026-11-03", status: "completed" });
  await createBooking(listing, guest, { checkIn: "2026-12-01", checkOut: "2026-12-03", status: "completed" });
  const agent = await loginAgent(app, guest);
  assert.strictEqual((await post(agent, listing)).status, 302);
  assert.strictEqual((await post(agent, listing)).status, 302);
  assert.strictEqual((await post(agent, listing)).status, 403);
});

test("legacy reviews without a booking still render and can be deleted by their author", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const author = await createUser();
  const legacy = await Review.create({ comment: "Old review", rating: 4, author: author._id });
  listing.reviews.push(legacy._id);
  await listing.save();
  const agent = await loginAgent(app, author);
  const page = await agent.get(`/listings/${listing._id}`);
  assert.match(page.text, /Old review/);
  const del = await agent.post(`/listings/${listing._id}/reviews/${legacy._id}?_method=DELETE`);
  assert.strictEqual(del.status, 302);
  assert.strictEqual(await Review.countDocuments(), 0);
});

test("deleting a missing review is a 404, not a hang", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const agent = await loginAgent(app, await createUser());
  const res = await agent.post(`/listings/${listing._id}/reviews/000000000000000000000000?_method=DELETE`);
  assert.strictEqual(res.status, 404);
});
