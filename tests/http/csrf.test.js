const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const { loginAgent, anonAgent, csrfTokenOf } = require("../helpers/auth");
const { EXEMPT_PATHS } = require("../../utils/csrf");
const Booking = require("../../models/booking");
const Listing = require("../../models/listing");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

// A logged-in agent WITHOUT the default CSRF header.
async function bareLogin(user) {
  const agent = request.agent(app);
  const t = await csrfTokenOf(agent, "/users/login");
  await agent.post("/users/login").type("form").send({ username: user.username, password: user.plainPassword, _csrf: t });
  return agent;
}

test("every state-changing route rejects a missing token with 403 and changes nothing", async () => {
  const host = await createUser();
  const guest = await createUser();
  const listing = await createListing(host);
  const booking = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const g = await bareLogin(guest);
  const h = await bareLogin(host);
  const cases = [
    [g, "post", "/bookings", { listingId: String(listing._id), checkIn: "2026-12-24", checkOut: "2026-12-25", guests: "1", idempotencyKey: "csrf-test-key-1" }],
    [g, "post", `/bookings/${booking._id}/cancel`, {}],
    [g, "post", `/bookings/${booking._id}/checkout`, { outcome: "success" }],
    [g, "post", `/wishlist/${listing._id}`, {}],
    [g, "post", `/listings/${listing._id}/reviews`, { "review[rating]": "5", "review[comment]": "x" }],
    [h, "post", `/listings/${listing._id}?_method=DELETE`, {}],
    [h, "post", `/listings/${listing._id}?_method=PUT`, { "listing[title]": "hacked" }],
    [request(app), "post", "/users/login", { username: guest.username, password: guest.plainPassword }],
    [request(app), "post", "/users/signup", { username: "newbie", email: "n@example.test", password: "Test@1234", confirmPassword: "Test@1234" }],
  ];
  for (const [agent, method, url, body] of cases) {
    const res = await agent[method](url).type("form").send(body);
    assert.strictEqual(res.status, 403, `${method.toUpperCase()} ${url} without token`);
  }
  assert.strictEqual(await Booking.countDocuments(), 1);
  assert.strictEqual((await Booking.findById(booking._id)).status, "confirmed");
  assert.ok(await Listing.findById(listing._id));
  assert.notStrictEqual((await Listing.findById(listing._id)).title, "hacked");
});

test("a wrong token or another session's token is rejected; the right one works", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const me = await bareLogin(await createUser());
  const other = await anonAgent(app);
  const othersToken = await csrfTokenOf(other);
  assert.strictEqual((await me.post(`/wishlist/${listing._id}`).set("X-CSRF-Token", "0".repeat(64))).status, 403);
  assert.strictEqual((await me.post(`/wishlist/${listing._id}`).set("X-CSRF-Token", othersToken)).status, 403);
  const mine = await csrfTokenOf(me);
  assert.strictEqual((await me.post(`/wishlist/${listing._id}`).type("form").send({ _csrf: mine })).status, 303);
});

test("multipart forms carry the token in the query string", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const agent = await bareLogin(host);
  const edit = await agent.get(`/listings/${listing._id}/edit`);
  const m = /action="\/listings\/[a-f0-9]+\?_method=PUT&(?:amp;)?_csrf=([a-f0-9]+)"/.exec(edit.text);
  assert.ok(m, "edit form action carries the token");
  const res = await agent
    .post(`/listings/${listing._id}?_method=PUT&_csrf=${m[1]}`)
    .field("listing[title]", "Renamed").field("listing[description]", "d").field("listing[location]", "Goa")
    .field("listing[country]", "India").field("listing[category]", "Rooms").field("listing[price]", "1000");
  assert.strictEqual(res.status, 302);
  assert.strictEqual((await Listing.findById(listing._id)).title, "Renamed");
});

test("every POST form rendered by the app includes a CSRF token", async () => {
  const host = await createUser();
  const guest = await createUser();
  const listing = await createListing(host);
  const booking = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const g = await loginAgent(app, guest);
  const h = await loginAgent(app, host);
  const pages = [
    await request(app).get("/users/login"),
    await request(app).get("/users/signup"),
    await g.get(`/listings/${listing._id}`),
    await g.get(`/bookings/${booking._id}/cancel`),
    await h.get(`/listings/${listing._id}`),
    await h.get("/listings/mylistings"),
    await h.get("/listings/new"),
  ];
  for (const res of pages) {
    const forms = res.text.match(/<form[\s\S]*?<\/form>/gi) || [];
    for (const f of forms) {
      if (!/method="POST"/i.test(f)) continue;
      assert.ok(/name="_csrf"/.test(f) || /_csrf=/.test(f), `form without token: ${f.slice(0, 120)}`);
    }
  }
});

test("only the signature-authenticated Razorpay webhook is exempt", () => {
  assert.deepStrictEqual(EXEMPT_PATHS, ["/webhooks/razorpay"]);
});
