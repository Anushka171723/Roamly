const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Booking = require("../../models/booking");
const svc = require("../../services/bookings");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

async function holdFor() {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const stranger = await createUser();
  const { booking } = await svc.createHold({ guestId: guest._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-22", guests: 1 });
  return { host, guest, stranger, booking };
}

test("the guest confirms an active hold; repeating is a harmless redirect", async () => {
  const { guest, booking } = await holdFor();
  const agent = await loginAgent(app, guest);
  const page = await agent.get(`/bookings/${booking._id}`);
  assert.match(page.text, new RegExp(`action="/bookings/${booking._id}/confirm"`));
  const res = await agent.post(`/bookings/${booking._id}/confirm`);
  assert.strictEqual(res.status, 303);
  assert.strictEqual((await Booking.findById(booking._id)).status, "confirmed");
  const again = await agent.post(`/bookings/${booking._id}/confirm`);
  assert.strictEqual(again.status, 303);
});

test("the host gets 403 and a stranger 404", async () => {
  const { host, stranger, booking } = await holdFor();
  assert.strictEqual((await (await loginAgent(app, host)).post(`/bookings/${booking._id}/confirm`)).status, 403);
  assert.strictEqual((await (await loginAgent(app, stranger)).post(`/bookings/${booking._id}/confirm`)).status, 404);
  assert.strictEqual((await Booking.findById(booking._id)).status, "pending_hold");
});

test("an expired hold cannot be confirmed and says the dates were released", async () => {
  const { guest, booking } = await holdFor();
  const agent = await loginAgent(app, guest);
  clock.advance(10 * 60 * 1000);
  const res = await agent.post(`/bookings/${booking._id}/confirm`);
  assert.strictEqual(res.status, 409);
  assert.match(res.text, /dates were released/);
  assert.strictEqual((await Booking.findById(booking._id)).status, "expired");
});
