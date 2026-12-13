const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const Listing = require("../../models/listing");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

const has = (res, l) => res.text.includes(`/listings/${l._id}"`);

test("price, guests and dates filters combine with country and category", async () => {
  const host = await createUser();
  const guest = await createUser();
  const cheap = await createListing(host, { title: "Cheap", pricing: { nightlyPaise: 80000 }, maxGuests: 2, country: "India", category: "Rooms" });
  const mid = await createListing(host, { title: "Mid", pricing: { nightlyPaise: 150000 }, maxGuests: 6, country: "India", category: "Rooms" });
  const pricey = await createListing(host, { title: "Pricey", pricing: { nightlyPaise: 500000 }, maxGuests: 10, country: "India", category: "Rooms" });
  const abroad = await createListing(host, { title: "Abroad", pricing: { nightlyPaise: 150000 }, maxGuests: 6, country: "Italy", category: "Rooms" });

  let res = await request(app).get("/listings?minPrice=1000&maxPrice=2000");
  assert.ok(has(res, mid) && has(res, abroad) && !has(res, cheap) && !has(res, pricey));

  res = await request(app).get("/listings?guests=6&country=India");
  assert.ok(has(res, mid) && has(res, pricey) && !has(res, cheap) && !has(res, abroad));

  res = await request(app).get("/listings?guests=4&category=Rooms&maxPrice=2000");
  assert.ok(has(res, mid) && has(res, abroad) && !has(res, cheap) && !has(res, pricey));

  // a booked night inside the range excludes the listing; a booking ending on check-in day does not
  await createBooking(mid, guest, { checkIn: "2026-12-21", checkOut: "2026-12-22" });
  await createBooking(abroad, guest, { checkIn: "2026-12-18", checkOut: "2026-12-20" });
  await createBooking(pricey, guest, { checkIn: "2026-12-22", checkOut: "2026-12-24" }); // starts on our checkout day
  res = await request(app).get("/listings?checkIn=2026-12-20&checkOut=2026-12-22");
  assert.ok(!has(res, mid), "mid is booked on 12-21");
  assert.ok(has(res, abroad), "abroad's checkout day 12-20 is free");
  assert.ok(has(res, pricey), "pricey's booking starts on our checkout day");
  assert.ok(has(res, cheap));
});

test("expired holds do not hide listings from date search (lazy expiry)", async () => {
  const host = await createUser();
  const guest = await createUser();
  const l = await createListing(host);
  await createBooking(l, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22", status: "pending_hold" });
  let res = await request(app).get("/listings?checkIn=2026-12-20&checkOut=2026-12-22");
  assert.ok(!has(res, l));
  clock.advance(10 * 60 * 1000);
  res = await request(app).get("/listings?checkIn=2026-12-20&checkOut=2026-12-22");
  assert.ok(has(res, l));
});

test("legacy listings with only a rupee price are still price-filtered", async () => {
  const host = await createUser();
  const legacy = await createListing(host, { title: "Legacy" });
  await Listing.collection.updateOne({ _id: legacy._id }, { $unset: { pricing: "", maxGuests: "" }, $set: { price: 1200 } });
  assert.ok(has(await request(app).get("/listings?minPrice=1000&maxPrice=1500&guests=4"), legacy));
  assert.ok(!has(await request(app).get("/listings?minPrice=1300"), legacy));
});

test("invalid query values redirect with an error flash", async () => {
  for (const qs of ["minPrice=abc", "guests=0", "checkIn=2026-12-20", "checkIn=2026-12-22&checkOut=2026-12-20", "checkIn=2026-02-30&checkOut=2026-03-02", "minPrice=500&maxPrice=100"]) {
    const agent = request.agent(app);
    const res = await agent.get(`/listings?${qs}`);
    assert.strictEqual(res.status, 302, qs);
    assert.strictEqual(res.headers.location, "/listings");
    const follow = await agent.get("/listings");
    assert.match(follow.text, /alert-danger/, `flash shown for ${qs}`);
  }
});

test("pagination at 24 keeps the filters", async () => {
  const host = await createUser();
  for (let i = 0; i < 26; i++) await createListing(host, { title: `L${i}`, pricing: { nightlyPaise: 100000 }, country: "India" });
  const p1 = await request(app).get("/listings?country=India&maxPrice=2000");
  assert.strictEqual((p1.text.match(/class="card h-100 listing-card"/g) || []).length, 24);
  assert.match(p1.text, /href="\/listings\?country=India&amp;maxPrice=2000&amp;page=2"/);
  const p2 = await request(app).get("/listings?country=India&maxPrice=2000&page=2");
  assert.strictEqual((p2.text.match(/class="card h-100 listing-card"/g) || []).length, 2);
});
