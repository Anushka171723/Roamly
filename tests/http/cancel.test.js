const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const { assertNightInvariants } = require("../helpers/invariants");
const Booking = require("../../models/booking");
const BookingNight = require("../../models/bookingNight");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

let seq = 0;
const bookForm = (listing) => ({
  listingId: String(listing._id), checkIn: "2026-12-20", checkOut: "2026-12-22", guests: "1", idempotencyKey: `cancel-test-${++seq}-${Date.now()}`,
});

test("guest cancels before check-in: nights are freed and another guest can book them", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const booking = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const agent = await loginAgent(app, guest);

  const preview = await agent.get(`/bookings/${booking._id}/cancel`);
  assert.strictEqual(preview.status, 200);
  const res = await agent.post(`/bookings/${booking._id}/cancel`).type("form").send({ reason: "plans changed" });
  assert.strictEqual(res.status, 303);

  const after = await Booking.findById(booking._id);
  assert.strictEqual(after.status, "cancelled");
  assert.strictEqual(after.cancellation.role, "guest");
  assert.strictEqual(after.cancellation.reason, "plans changed");
  assert.ok(after.cancellation.by.equals(guest._id));
  assert.strictEqual(await BookingNight.countDocuments({ booking: booking._id }), 0);

  const other = await loginAgent(app, await createUser());
  const rebook = await other.post("/bookings").type("form").send(bookForm(listing));
  assert.strictEqual(rebook.status, 303, "released nights must be bookable again");
  await assertNightInvariants();
});

test("host can cancel; a stranger gets 404", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const booking = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const stranger = await loginAgent(app, await createUser());
  assert.strictEqual((await stranger.post(`/bookings/${booking._id}/cancel`)).status, 404);
  assert.strictEqual((await stranger.get(`/bookings/${booking._id}/cancel`)).status, 404);
  assert.strictEqual((await Booking.findById(booking._id)).status, "confirmed");

  const hostAgent = await loginAgent(app, host);
  assert.strictEqual((await hostAgent.post(`/bookings/${booking._id}/cancel`)).status, 303);
  const after = await Booking.findById(booking._id);
  assert.strictEqual(after.status, "cancelled");
  assert.strictEqual(after.cancellation.role, "host");
});

test("cancelling on the check-in day, after it, or twice is rejected and changes nothing", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const agent = await loginAgent(app, guest);
  const today = await createBooking(listing, guest, { checkIn: "2026-12-13", checkOut: "2026-12-15" });
  const r1 = await agent.post(`/bookings/${today._id}/cancel`);
  assert.strictEqual(r1.status, 409);
  assert.strictEqual((await Booking.findById(today._id)).status, "confirmed");
  assert.strictEqual(await BookingNight.countDocuments({ booking: today._id }), 2);

  const future = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  assert.strictEqual((await agent.post(`/bookings/${future._id}/cancel`)).status, 303);
  const twice = await agent.post(`/bookings/${future._id}/cancel`);
  assert.strictEqual(twice.status, 409);
  const cancelledAt = (await Booking.findById(future._id)).cancellation.at;
  assert.ok(cancelledAt);
});

test("reason longer than 500 characters is rejected", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const booking = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const agent = await loginAgent(app, guest);
  const res = await agent.post(`/bookings/${booking._id}/cancel`).type("form").send({ reason: "x".repeat(501) });
  assert.strictEqual(res.status, 400);
});
