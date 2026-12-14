const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing } = require("../helpers/factories");
const { loginAgent, anonAgent } = require("../helpers/auth");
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

let keySeq = 0;
const form = (listing, extra = {}) => ({
  listingId: String(listing._id),
  checkIn: "2026-12-20",
  checkOut: "2026-12-23",
  guests: "2",
  idempotencyKey: `test-key-${++keySeq}-${Date.now()}`,
  ...extra,
});

test("HTTP: 20 parallel guests posting the same dates -> one 303, nineteen 409", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const agents = [];
  for (let i = 0; i < 20; i++) agents.push(await loginAgent(app, await createUser()));

  const responses = await Promise.all(agents.map((a) => a.post("/bookings").type("form").send(form(listing))));
  const statuses = responses.map((r) => r.status);
  assert.strictEqual(statuses.filter((s) => s === 303).length, 1, `statuses: ${statuses}`);
  assert.strictEqual(statuses.filter((s) => s === 409).length, 19, `statuses: ${statuses}`);
  const winner = responses.find((r) => r.status === 303);
  assert.match(winner.headers.location, /^\/bookings\/[a-f0-9]{24}$/);
  assert.strictEqual(await BookingNight.countDocuments({ listing: listing._id }), 3);
  await assertNightInvariants();
});

test("HTTP: retry with the same idempotency key returns the same booking", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const agent = await loginAgent(app, await createUser());
  const body = form(listing);
  const first = await agent.post("/bookings").type("form").send(body);
  const second = await agent.post("/bookings").type("form").send(body);
  assert.strictEqual(first.status, 303);
  assert.strictEqual(second.status, 303);
  assert.strictEqual(first.headers.location, second.headers.location);
  const changed = await agent.post("/bookings").type("form").send({ ...body, guests: "3" });
  assert.strictEqual(changed.status, 409);
  assert.strictEqual(await Booking.countDocuments(), 1);
});

test("HTTP: validation and authorization", async () => {
  const host = await createUser();
  const listing = await createListing(host, { maxGuests: 4 });
  const guestAgent = await loginAgent(app, await createUser());
  const hostAgent = await loginAgent(app, host);

  const own = await hostAgent.post("/bookings").type("form").send(form(listing));
  assert.strictEqual(own.status, 403);

  for (const extra of [
    { checkIn: "2026-12-12" }, // past
    { checkIn: "2026-02-30" }, // not a date
    { checkIn: "20-12-2026" }, // wrong format
    { checkOut: "2026-12-20" }, // not after check-in
    { guests: "5" }, // above maxGuests
    { guests: "0" },
    { idempotencyKey: "" },
    { listingId: "not-an-id" },
  ]) {
    const res = await guestAgent.post("/bookings").type("form").send(form(listing, extra));
    assert.strictEqual(res.status, 400, `expected 400 for ${JSON.stringify(extra)}, got ${res.status}`);
  }

  // anonymous visitor with a valid CSRF token is sent to login
  const anon = await (await anonAgent(app)).post("/bookings").type("form").send(form(listing));
  assert.strictEqual(anon.status, 302);
  assert.strictEqual(anon.headers.location, "/login");
  assert.strictEqual(await Booking.countDocuments(), 0);
});

test("HTTP: the hold page renders for the guest and the host", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guestAgent = await loginAgent(app, await createUser());
  const res = await guestAgent.post("/bookings").type("form").send(form(listing));
  const page = await guestAgent.get(res.headers.location);
  assert.strictEqual(page.status, 200);
  assert.match(page.text, /data-status="pending_hold"/);
  assert.match(page.text, /data-total-paise="\d+"/);
  const hostAgent = await loginAgent(app, host);
  assert.strictEqual((await hostAgent.get(res.headers.location)).status, 200);
});

test("HTTP: listing page renders booking bounds in the listing timezone", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  clock.setNow("2026-12-13T18:31:00Z"); // 2026-12-14 in IST
  const page = await request(app).get(`/listings/${listing._id}`);
  assert.match(page.text, /min="2026-12-14"/);
  assert.match(page.text, /name="idempotencyKey" value="[0-9a-f-]{36}"/);
  assert.doesNotMatch(page.text, /nightlyRate \* 0\.1/);
});
