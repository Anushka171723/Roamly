const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Listing = require("../../models/listing");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

test("a listing with an active future booking cannot be deleted", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const agent = await loginAgent(app, host);
  const res = await agent.post(`/listings/${listing._id}?_method=DELETE`);
  assert.strictEqual(res.status, 302);
  assert.strictEqual(res.headers.location, `/listings/${listing._id}`);
  assert.ok(await Listing.findById(listing._id), "listing must still exist");
});

test("a listing with only past or cancelled bookings can be deleted", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  await createBooking(listing, guest, { checkIn: "2026-12-01", checkOut: "2026-12-03", status: "completed" });
  await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22", status: "cancelled" });
  const agent = await loginAgent(app, host);
  const res = await agent.post(`/listings/${listing._id}?_method=DELETE`);
  assert.strictEqual(res.status, 302);
  assert.strictEqual(res.headers.location, "/listings");
  assert.strictEqual(await Listing.findById(listing._id), null);
});

test("an expired hold does not block deletion (lazy expiry)", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22", status: "pending_hold" });
  clock.advance(11 * 60 * 1000);
  const agent = await loginAgent(app, host);
  const res = await agent.post(`/listings/${listing._id}?_method=DELETE`);
  assert.strictEqual(res.headers.location, "/listings");
});
