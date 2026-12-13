const User = require("../../models/user");
const Listing = require("../../models/listing");

let seq = 0;
const PASSWORD = "Test@1234";

async function createUser(name) {
  seq += 1;
  const username = name || `user_${Date.now() % 100000}_${seq}`;
  const user = new User({ username, email: `${username}@example.test` });
  await User.register(user, PASSWORD);
  user.plainPassword = PASSWORD;
  return user;
}

// Inserts a listing directly: no Cloudinary upload, no Mapbox geocoding.
async function createListing(owner, overrides = {}) {
  seq += 1;
  const listing = new Listing({
    title: `Test listing ${seq}`,
    description: "A test listing",
    image: { url: "https://example.test/img.jpg", filename: "test" },
    pricing: { nightlyPaise: 100000, cleaningFeePaise: 10000 },
    location: "Goa",
    country: "India",
    category: "Rooms",
    owner: owner._id,
    geometry: { type: "Point", coordinates: [73.8, 15.5] },
    ...overrides,
  });
  await listing.save();
  return listing;
}

// Insert a booking directly in any state (with matching BookingNights for
// night-owning states). Bypasses createHold's "not in the past" rule so tests
// can build current/past stays.
async function createBooking(listing, guest, { checkIn, checkOut, status = "confirmed", guests = 1, ...extra } = {}) {
  const Booking = require("../../models/booking");
  const BookingNight = require("../../models/bookingNight");
  const pricing = require("../../services/pricing");
  const config = require("../../config/booking");
  const { enumerateNights } = require("../../utils/dates");
  const clock = require("../../utils/clock");
  const nights = enumerateNights(checkIn, checkOut);
  const now = clock.now();
  const booking = await Booking.create({
    listing: listing._id,
    guest: guest._id,
    host: listing.owner,
    checkIn,
    checkOut,
    nights: nights.length,
    guests,
    listingTimezone: listing.timezone || "Asia/Kolkata",
    status,
    holdExpiresAt: new Date(now.getTime() + 10 * 60 * 1000),
    confirmedAt: ["confirmed", "completed"].includes(status) ? now : undefined,
    pricing: pricing.quote(listing, checkIn, checkOut),
    cancellationPolicy: config.DEFAULT_CANCELLATION_POLICY,
    ...extra,
  });
  if (["pending_hold", "confirmed", "completed"].includes(status)) {
    await BookingNight.insertMany(nights.map((night) => ({ listing: listing._id, night, booking: booking._id })));
  }
  return booking;
}

module.exports = { createUser, createListing, createBooking, PASSWORD };
