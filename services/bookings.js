// Booking business logic. No req/res here; callers pass plain values.
const crypto = require("crypto");
const Booking = require("../models/booking");
const BookingNight = require("../models/bookingNight");
const Listing = require("../models/listing");
const config = require("../config/booking");
const clock = require("../utils/clock");
const httpError = require("../utils/httpError");
const { isValidObjectId } = require("../utils/objectId");
const { isValidDateStr, enumerateNights, todayInTz, addDays, daysBetween } = require("../utils/dates");
const { timezoneOf, maxGuestsOf } = require("../utils/listingPricing");
const pricing = require("./pricing");
const { transition } = require("./bookingState");

function isDuplicateKey(err) {
  if (!err) return false;
  if (err.code === 11000) return true;
  const writeErrors = err.writeErrors || (err.result && err.result.writeErrors) || [];
  return writeErrors.some((e) => e.code === 11000 || (e.err && e.err.code === 11000));
}

function requestHashOf({ listingId, checkIn, checkOut, guests }) {
  const canonical = JSON.stringify({
    listingId: String(listingId),
    checkIn,
    checkOut,
    guests: Number(guests),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

// Business validation of a stay (format + calendar rules in the listing timezone).
function validateStay(listing, { checkIn, checkOut, guests }) {
  if (!isValidDateStr(checkIn) || !isValidDateStr(checkOut)) {
    throw httpError(400, "Dates must be real calendar dates in YYYY-MM-DD format.", "INVALID_DATE");
  }
  const today = todayInTz(timezoneOf(listing));
  if (checkIn < today) throw httpError(400, "Check-in date cannot be in the past.", "PAST_DATE");
  if (checkOut <= checkIn) throw httpError(400, "Check-out must be after check-in.", "INVALID_RANGE");
  const nights = daysBetween(checkIn, checkOut);
  if (nights > config.MAX_NIGHTS) {
    throw httpError(400, `Stays are limited to ${config.MAX_NIGHTS} nights.`, "TOO_LONG");
  }
  if (checkIn > addDays(today, config.MAX_ADVANCE_DAYS)) {
    throw httpError(400, `Bookings open at most ${config.MAX_ADVANCE_DAYS} days ahead.`, "TOO_FAR");
  }
  const g = Number(guests);
  if (!Number.isInteger(g) || g < 1 || g > maxGuestsOf(listing)) {
    throw httpError(400, `Guests must be between 1 and ${maxGuestsOf(listing)}.`, "INVALID_GUESTS");
  }
  return { today, nights, guests: g };
}

async function loadListing(listingId) {
  if (!isValidObjectId(String(listingId))) throw httpError(404, "Listing not found.", "NOT_FOUND");
  const listing = await Listing.findById(listingId);
  if (!listing) throw httpError(404, "Listing not found.", "NOT_FOUND");
  return listing;
}

// Delete every night owned by a booking and record the release. Idempotent.
async function releaseNights(bookingId) {
  await BookingNight.deleteMany({ booking: bookingId });
  await Booking.updateOne({ _id: bookingId, nightsReleasedAt: null }, { $set: { nightsReleasedAt: clock.now() } });
}

// pending_hold -> expired, only if the hold time has passed. Returns the expired booking or null.
async function expireHold(bookingId) {
  const now = clock.now();
  const expired = await transition(bookingId, "pending_hold", "expired", { expiredAt: now }, { holdExpiresAt: { $lte: now } });
  if (expired) await releaseNights(expired._id);
  return expired;
}

async function expireIfDue(booking) {
  if (booking && booking.status === "pending_hold" && booking.holdExpiresAt && booking.holdExpiresAt <= clock.now()) {
    const expired = await expireHold(booking._id);
    if (expired) return expired;
    return Booking.findById(booking._id);
  }
  return booking;
}

// Lazy expiry: expire due holds that own any of these nights on this listing.
async function expireDueHoldsForNights(listingId, nights) {
  if (!nights.length) return 0;
  const owners = await BookingNight.distinct("booking", { listing: listingId, night: { $in: nights } });
  if (!owners.length) return 0;
  const due = await Booking.find(
    { _id: { $in: owners }, status: "pending_hold", holdExpiresAt: { $lte: clock.now() } },
    { _id: 1 }
  );
  let count = 0;
  for (const b of due) if (await expireHold(b._id)) count += 1;
  return count;
}

// Lazy expiry for a date range across many (or all) listings, used by availability checks.
async function expireDueHoldsInRange(fromNight, toNightExclusive, listingIds = null) {
  const filter = { night: { $gte: fromNight, $lt: toNightExclusive } };
  if (listingIds) filter.listing = { $in: listingIds };
  const owners = await BookingNight.distinct("booking", filter);
  if (!owners.length) return 0;
  const due = await Booking.find(
    { _id: { $in: owners }, status: "pending_hold", holdExpiresAt: { $lte: clock.now() } },
    { _id: 1 }
  );
  let count = 0;
  for (const b of due) if (await expireHold(b._id)) count += 1;
  return count;
}

// Insert one BookingNight per night, in date order. On any failure, delete every
// night this booking managed to insert (partial-claim cleanup).
async function claimNights(booking, nights) {
  const docs = nights.map((night) => ({ listing: booking.listing, night, booking: booking._id }));
  try {
    await BookingNight.insertMany(docs, { ordered: true });
    return { ok: true };
  } catch (err) {
    await BookingNight.deleteMany({ booking: booking._id });
    if (isDuplicateKey(err)) return { ok: false };
    throw err;
  }
}

function replayOrConflict(existing, requestHash) {
  if (existing.requestHash === requestHash) return { booking: existing, replay: true };
  throw httpError(
    409,
    "This booking request was already used for different details. Please reload the page and try again.",
    "IDEMPOTENCY_CONFLICT"
  );
}

/**
 * Create a 10-minute hold. The unique {listing, night} index is the only
 * availability guarantee; nothing here reads availability first.
 * Returns { booking, replay }.
 */
async function createHold({ guestId, listingId, checkIn, checkOut, guests, idempotencyKey, specialRequests }) {
  const listing = await loadListing(listingId);
  if (listing.owner.equals(guestId)) {
    throw httpError(403, "You cannot book your own listing.", "OWN_LISTING");
  }
  const stay = validateStay(listing, { checkIn, checkOut, guests });
  const requestHash = requestHashOf({ listingId: listing._id, checkIn, checkOut, guests: stay.guests });

  if (idempotencyKey) {
    const existing = await Booking.findOne({ guest: guestId, idempotencyKey });
    if (existing) return replayOrConflict(existing, requestHash);
  }

  const nights = enumerateNights(checkIn, checkOut);
  const now = clock.now();
  let booking;
  try {
    booking = await Booking.create({
      listing: listing._id,
      guest: guestId,
      host: listing.owner,
      checkIn,
      checkOut,
      nights: nights.length,
      guests: stay.guests,
      listingTimezone: timezoneOf(listing),
      status: "pending_hold",
      holdExpiresAt: new Date(now.getTime() + config.HOLD_MINUTES * 60 * 1000),
      idempotencyKey: idempotencyKey || undefined,
      requestHash,
      pricing: pricing.quote(listing, checkIn, checkOut),
      cancellationPolicy: config.DEFAULT_CANCELLATION_POLICY,
      specialRequests,
    });
  } catch (err) {
    if (idempotencyKey && isDuplicateKey(err)) {
      // A concurrent request with the same key won the insert.
      const existing = await Booking.findOne({ guest: guestId, idempotencyKey });
      if (existing) return replayOrConflict(existing, requestHash);
    }
    throw err;
  }

  let claim;
  try {
    // Lazy expiry on hold creation: free nights held by holds that already timed out.
    await expireDueHoldsForNights(listing._id, nights);
    claim = await claimNights(booking, nights);
    if (!claim.ok && (await expireDueHoldsForNights(listing._id, nights)) > 0) {
      claim = await claimNights(booking, nights); // retry once after lazy expiry
    }
  } catch (err) {
    await markConflict(booking._id, "claim_error");
    throw err;
  }

  if (!claim.ok) {
    await markConflict(booking._id, "dates_unavailable");
    throw httpError(409, "Sorry, those dates are not available.", "DATES_UNAVAILABLE");
  }
  return { booking, replay: false };
}

async function markConflict(bookingId, reason) {
  const now = clock.now();
  await transition(bookingId, "pending_hold", "conflict", { conflictAt: now, conflictReason: reason });
  await releaseNights(bookingId);
}

module.exports = {
  createHold,
  claimNights,
  releaseNights,
  expireHold,
  expireIfDue,
  expireDueHoldsForNights,
  expireDueHoldsInRange,
  validateStay,
  requestHashOf,
  isDuplicateKey,
  loadListing,
};
