const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Review = require("../../models/review");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

test("listing pages never contain the host's or reviewers' email addresses", async () => {
  const host = await createUser("pii_host");
  const reviewer = await createUser("pii_reviewer");
  const listing = await createListing(host);
  const review = await Review.create({ comment: "nice", rating: 5, author: reviewer._id, listing: listing._id });
  listing.reviews.push(review._id);
  await listing.save();

  const pages = [
    await request(app).get(`/listings/${listing._id}`),
    await (await loginAgent(app, await createUser())).get(`/listings/${listing._id}`),
    await (await loginAgent(app, host)).get(`/listings/${listing._id}`),
  ];
  for (const res of pages) {
    assert.strictEqual(res.status, 200);
    assert.ok(res.text.includes("pii_host"), "username is still shown");
    assert.ok(!res.text.includes(host.email), "host email leaked");
    assert.ok(!res.text.includes(reviewer.email), "reviewer email leaked");
    assert.ok(!/"hash"|"salt"/.test(res.text));
  }
});

test("host dashboard and booking pages do not show guest emails", async () => {
  const host = await createUser();
  const guest = await createUser();
  const listing = await createListing(host);
  const booking = await createBooking(listing, guest, { checkIn: "2027-01-20", checkOut: "2027-01-22" });
  const agent = await loginAgent(app, host);
  for (const url of ["/bookings/host/bookings", `/bookings/${booking._id}`]) {
    const res = await agent.get(url);
    assert.strictEqual(res.status, 200);
    assert.ok(!res.text.includes(guest.email), `${url} leaked the guest email`);
  }
});
