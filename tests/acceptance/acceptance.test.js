// Consolidated acceptance suite. Each numbered test covers one core scenario and
// runs through the real HTTP stack where it can.
// Finer-grained cases live in tests/unit, tests/integration and tests/http.
const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const { assertNightInvariants } = require("../helpers/invariants");
const Booking = require("../../models/booking");
const BookingNight = require("../../models/bookingNight");
const Review = require("../../models/review");
const svc = require("../../services/bookings");
const { quote } = require("../../services/pricing");
const { computeRefund } = require("../../services/refunds");
const config = require("../../config/booking");
const { addDays } = require("../../utils/dates");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z"); // 2026-12-13, 11:30 IST
});
afterEach(() => clock.reset());

let keySeq = 0;
const form = (listing, extra = {}) => ({
  listingId: String(listing._id),
  checkIn: "2026-12-20",
  checkOut: "2026-12-23",
  guests: "2",
  idempotencyKey: `acc-key-${++keySeq}-${Date.now()}`,
  ...extra,
});

test("acceptance 1: twenty parallel requests for the same dates: exactly one succeeds", async () => {
  const listing = await createListing(await createUser());
  const agents = [];
  for (let i = 0; i < 20; i++) agents.push(await loginAgent(app, await createUser()));
  const res = await Promise.all(agents.map((a) => a.post("/bookings").type("form").send(form(listing))));
  assert.strictEqual(res.filter((r) => r.status === 303).length, 1);
  assert.strictEqual(res.filter((r) => r.status === 409).length, 19);
  assert.strictEqual(await BookingNight.countDocuments({ listing: listing._id }), 3);
  await assertNightInvariants();
});

test("acceptance 2: adjacent stays (check-out day = next check-in day) both succeed", async () => {
  const listing = await createListing(await createUser());
  const [a, b] = [await createUser(), await createUser()];
  const first = await svc.createHold({ guestId: a._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-23", guests: 1 });
  const second = await svc.createHold({ guestId: b._id, listingId: listing._id, checkIn: "2026-12-23", checkOut: "2026-12-25", guests: 1 });
  assert.strictEqual(first.booking.status, "pending_hold");
  assert.strictEqual(second.booking.status, "pending_hold");
  assert.strictEqual(await BookingNight.countDocuments({ listing: listing._id }), 5);
  await assertNightInvariants();
});

test("acceptance 3: idempotent retry: same key + same request -> same booking; same key + different request -> 409", async () => {
  const listing = await createListing(await createUser());
  const agent = await loginAgent(app, await createUser());
  const body = form(listing);
  const first = await agent.post("/bookings").type("form").send(body);
  const retry = await agent.post("/bookings").type("form").send(body);
  assert.strictEqual(first.status, 303);
  assert.strictEqual(retry.headers.location, first.headers.location);
  const different = await agent.post("/bookings").type("form").send({ ...body, guests: "3" });
  assert.strictEqual(different.status, 409);
  assert.strictEqual(await Booking.countDocuments(), 1);
  assert.strictEqual(await BookingNight.countDocuments(), 3);
});

test("acceptance 4: pricing boundaries: 6/7 and 27/28 nights, Friday/Saturday, seasonal start/end, rounding", () => {
  const base = { nightlyPaise: 100000, cleaningFeePaise: 0, weekendMultiplierBps: 10000, weeklyDiscountBps: 1000, monthlyDiscountBps: 2000, seasonalRules: [] };
  const L = (p = {}) => ({ pricing: { ...base, ...p } });
  const discount = (n) => quote(L(), "2026-12-01", addDays("2026-12-01", n)).lengthDiscountBps;
  assert.deepStrictEqual([6, 7, 27, 28].map(discount), [0, 1000, 1000, 2000]);

  // 2026-12-17 Thu .. 2026-12-20 Sun: Fri 18 and Sat 19 are the only weekend nights.
  const wk = quote(L({ weekendMultiplierBps: 15000 }), "2026-12-17", "2026-12-20");
  assert.deepStrictEqual(wk.lines.filter((l) => l.weekend).map((l) => l.night), ["2026-12-18", "2026-12-19"]);

  // Seasonal rule [start, end): the start night is surcharged, the end night is not.
  const rules = [{ start: "2026-12-20", end: "2026-12-22", multiplierBps: 20000 }];
  const seasonal = quote(L({ seasonalRules: rules }), "2026-12-19", "2026-12-23");
  const byNight = Object.fromEntries(seasonal.lines.map((l) => [l.night, l.paise]));
  assert.strictEqual(byNight["2026-12-19"], 100000);
  assert.strictEqual(byNight["2026-12-20"], 200000);
  assert.strictEqual(byNight["2026-12-21"], 200000);
  assert.strictEqual(byNight["2026-12-22"], 100000);

  // Rounding stays in whole paise.
  const odd = quote(L({ nightlyPaise: 33333, weekendMultiplierBps: 12345 }), "2026-12-17", "2026-12-20");
  assert.ok(Number.isInteger(odd.totalPaise));
  assert.ok(odd.lines.every((l) => Number.isInteger(l.paise)));
});

test("acceptance 5: refund boundaries: 7, 6, 3 and 2 days; midnight in the listing timezone", () => {
  const pricing = { nightlyAfterDiscountPaise: 300000, cleaningFeePaise: 20000, serviceFeePaise: 45000, taxableBasePaise: 365000, taxPaise: 43800, totalPaise: 408800 };
  const booking = { checkIn: "2026-12-20", status: "confirmed", listingTimezone: "Asia/Kolkata", pricing, cancellationPolicy: config.DEFAULT_CANCELLATION_POLICY };
  const nightlyRefund = (days) => computeRefund(booking, { role: "guest", today: addDays(booking.checkIn, -days), wasPaid: true }).nightlyPaise;
  assert.deepStrictEqual([7, 6, 3, 2].map(nightlyRefund), [300000, 150000, 150000, 0]);
  // Cleaning is refunded at every tier; the service fee never is (guest cancellation).
  const two = computeRefund(booking, { role: "guest", today: "2026-12-18", wasPaid: true });
  assert.strictEqual(two.cleaningPaise, 20000);
  assert.strictEqual(two.servicePaise, 0);
  // 23:59 IST and 00:01 IST on the next day fall on different calendar days in the listing timezone.
  clock.setNow("2026-12-13T18:29:00Z"); // 23:59 IST on the 13th -> 7 days before check-in
  assert.strictEqual(svc.cancellability(booking).daysBefore, 7);
  clock.setNow("2026-12-13T18:31:00Z"); // 00:01 IST on the 14th -> 6 days: the day flips at IST midnight, not UTC
  assert.strictEqual(svc.cancellability(booking).daysBefore, 6);
});

test("acceptance 6: cancelling releases the nights so another guest can book them", async () => {
  const listing = await createListing(await createUser());
  const [a, b] = [await createUser(), await createUser()];
  const { booking } = await svc.createHold({ guestId: a._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-23", guests: 1 });
  const agent = await loginAgent(app, a);
  const res = await agent.post(`/bookings/${booking._id}/cancel`).type("form").send({});
  assert.ok([302, 303].includes(res.status), `status ${res.status}`);
  assert.strictEqual((await Booking.findById(booking._id)).status, "cancelled");
  assert.strictEqual(await BookingNight.countDocuments({ booking: booking._id }), 0);
  const again = await svc.createHold({ guestId: b._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-23", guests: 1 });
  assert.strictEqual(again.booking.status, "pending_hold");
  await assertNightInvariants();
});

test("acceptance 7: review gating: only after a completed stay, once per booking", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const stranger = await createUser();
  await createBooking(listing, guest, { checkIn: "2026-12-12", checkOut: "2026-12-16" }); // still in progress
  const post = (agent) => agent.post(`/listings/${listing._id}/reviews`).type("form").send({ "review[rating]": "5", "review[comment]": "Great" });
  const guestAgent = await loginAgent(app, guest);
  assert.strictEqual((await post(guestAgent)).status, 403, "stay not finished");
  assert.strictEqual((await post(await loginAgent(app, stranger))).status, 403, "never stayed");
  assert.strictEqual((await post(await loginAgent(app, host))).status, 403, "host");
  clock.setNow("2026-12-16T06:00:00Z"); // check-out day: stay is completed
  assert.strictEqual((await post(guestAgent)).status, 302);
  assert.strictEqual((await post(guestAgent)).status, 403, "second review for the same booking");
  assert.strictEqual(await Review.countDocuments(), 1);
});

test("acceptance 8: unauthorized access is rejected (anonymous, third party, host-only, guest-only)", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const stranger = await createUser();
  const booking = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const url = `/bookings/${booking._id}`;

  const anon = await request(app).get(url);
  assert.strictEqual(anon.status, 302);
  assert.strictEqual(anon.headers.location, "/login");

  const strangerAgent = await loginAgent(app, stranger);
  assert.strictEqual((await strangerAgent.get(url)).status, 404);
  await strangerAgent.post(`${url}/cancel`).type("form").send({});
  assert.strictEqual((await Booking.findById(booking._id)).status, "confirmed", "a third party cannot cancel");

  // Host-only: a guest (non-owner) cannot change the listing's pricing.
  const guestAgent = await loginAgent(app, guest);
  const edit = await guestAgent
    .post(`/listings/${listing._id}?_method=PUT`)
    .field("listing[title]", "Hijacked").field("listing[description]", "d").field("listing[location]", "Goa")
    .field("listing[country]", "India").field("listing[category]", "Rooms").field("listing[price]", "1");
  assert.ok(edit.status >= 300, `non-owner edit: ${edit.status}`);
  assert.notStrictEqual((await require("../../models/listing").findById(listing._id)).title, "Hijacked");

  // Guest-only: the host cannot pay for or book their own listing.
  const hostAgent = await loginAgent(app, host);
  const own = await hostAgent.post("/bookings").type("form").send(form(listing));
  assert.ok([400, 403].includes(own.status), `host booking own listing: ${own.status}`);
  assert.strictEqual(await Booking.countDocuments({ guest: host._id }), 0);
});
