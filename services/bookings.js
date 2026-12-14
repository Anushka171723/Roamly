// Booking business logic. No req/res here; callers pass plain values.
const crypto = require("crypto");
const mongoose = require("mongoose");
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

// ---- Derived status (lazy, persisted with CAS) ----------------------------

// confirmed -> completed once today (listing timezone) is on/after checkOut.
async function completeIfDue(booking) {
  if (!booking || booking.status !== "confirmed") return booking;
  const today = todayInTz(booking.listingTimezone || config.DEFAULT_TIMEZONE);
  if (typeof booking.checkOut !== "string" || booking.checkOut > today) return booking;
  const done = await transition(booking._id, "confirmed", "completed", { completedAt: clock.now() });
  return done || Booking.findById(booking._id);
}

// Bring a booking's stored status up to date (expiry and completion).
async function refreshStatus(booking) {
  return completeIfDue(await expireIfDue(booking));
}

// Bulk lazy update for a scope (e.g. { guest } or { host }); used by dashboards and the sweeper.
async function completeDueBookings(scope = {}) {
  const tzs = await Booking.distinct("listingTimezone", { ...scope, status: "confirmed" });
  let modified = 0;
  for (const tz of tzs) {
    const today = todayInTz(tz || config.DEFAULT_TIMEZONE);
    const r = await Booking.updateMany(
      { ...scope, status: "confirmed", listingTimezone: tz, checkOut: { $type: "string", $lte: today } },
      { $set: { status: "completed", completedAt: clock.now() } }
    );
    modified += r.modifiedCount;
  }
  return modified;
}

async function expireDueHolds(scope = {}, limit = 500) {
  const due = await Booking.find(
    { ...scope, status: "pending_hold", holdExpiresAt: { $lte: clock.now() } },
    { _id: 1 }
  ).limit(limit);
  let count = 0;
  for (const b of due) if (await expireHold(b._id)) count += 1;
  return count;
}

async function refreshScope(scope) {
  await expireDueHolds(scope);
  await completeDueBookings(scope);
}

// ---- Confirm and cancel ---------------------------------------------------------

/**
 * pending_hold -> confirmed, only for the guest and only while the hold is active.
 * The CAS condition holdExpiresAt > now makes confirm and expiry mutually exclusive.
 * Returns { booking, already }.
 */
async function confirmHold(bookingId, guestId, { paymentId } = {}) {
  const now = clock.now();
  const set = { confirmedAt: now };
  if (paymentId) set.payment = paymentId;
  const confirmed = await transition(bookingId, "pending_hold", "confirmed", set, {
    guest: guestId,
    holdExpiresAt: { $gt: now },
  });
  if (confirmed) {
    const owned = await BookingNight.countDocuments({ booking: confirmed._id });
    if (owned !== confirmed.nights) {
      // Should be impossible; fail loudly rather than confirm a booking without its nights.
      throw new Error(`Booking ${confirmed._id} confirmed with ${owned}/${confirmed.nights} nights`);
    }
    return { booking: confirmed, already: false };
  }
  const current = await Booking.findById(bookingId);
  if (!current || !current.guest.equals(guestId)) throw httpError(404, "Booking not found.", "NOT_FOUND");
  if (current.status === "confirmed") return { booking: current, already: true };
  const refreshed = await expireIfDue(current); // lazy expiry on confirm
  if (refreshed.status === "expired") {
    throw httpError(409, "Your 10-minute hold expired and the dates were released. Please book again.", "HOLD_EXPIRED");
  }
  throw httpError(409, `This booking is ${refreshed.status} and cannot be confirmed.`, "INVALID_STATE");
}

// Whether a booking can be cancelled now (status + "before the check-in day").
function cancellability(booking) {
  if (!["pending_hold", "confirmed"].includes(booking.status)) {
    return { allowed: false, reason: `A ${booking.status} booking cannot be cancelled.` };
  }
  const today = todayInTz(booking.listingTimezone || config.DEFAULT_TIMEZONE);
  if (typeof booking.checkIn !== "string" || today >= booking.checkIn) {
    return { allowed: false, reason: "Bookings can only be cancelled before the check-in day." };
  }
  return { allowed: true, today, daysBefore: daysBetween(today, booking.checkIn) };
}

// Refund for cancelling this booking now, from its snapshots (null-safe for holds).
function refundFor(booking, role, today) {
  const refunds = require("./refunds");
  return refunds.computeRefund(booking, { role, today, wasPaid: booking.status === "confirmed" });
}

/**
 * Cancel by the guest or the host before the check-in day. Releases nights and
 * snapshots the refund. Returns the cancelled booking.
 */
async function cancelBooking(bookingId, { userId, role, reason }) {
  let booking = await Booking.findById(bookingId);
  if (!booking) throw httpError(404, "Booking not found.", "NOT_FOUND");
  booking = await refreshStatus(booking);
  const check = cancellability(booking);
  if (!check.allowed) throw httpError(409, check.reason, "NOT_CANCELLABLE");
  const from = booking.status;
  const now = clock.now();
  const refund = refundFor(booking, role, check.today);
  const cancelled = await transition(booking._id, from, "cancelled", {
    cancellation: { at: now, by: userId, role, reason: reason || undefined },
    refund,
  });
  if (!cancelled) throw httpError(409, "This booking changed while you were cancelling. Please reload.", "CONFLICT");
  await releaseNights(cancelled._id);
  // Move money back on the original payment (simulated or Razorpay), if there was one.
  await require("./checkout").refundCancelledBooking(cancelled);
  return Booking.findById(cancelled._id);
}

// ---- Dashboards ------------------------------------------------------------

const PAGE_SIZE = 20;
const TRIP_TABS = ["upcoming", "current", "past", "cancelled"];

function tripTab(b) {
  const today = todayInTz(b.listingTimezone || config.DEFAULT_TIMEZONE);
  if (b.status === "pending_hold") return "upcoming";
  if (b.status === "confirmed") return b.checkIn > today ? "upcoming" : "current";
  if (b.status === "completed") return "past";
  return "cancelled"; // cancelled, expired, conflict
}

async function listGuestTrips(guestId, { tab = "upcoming", page = 1 } = {}) {
  if (!TRIP_TABS.includes(tab)) tab = "upcoming";
  page = Math.max(1, Number.parseInt(page, 10) || 1);
  await refreshScope({ guest: guestId });
  const all = await Booking.find({ guest: guestId }).populate("listing").sort({ checkIn: 1, createdAt: -1 });
  const live = all.filter((b) => b.listing);
  const counts = Object.fromEntries(TRIP_TABS.map((t) => [t, 0]));
  for (const b of live) counts[tripTab(b)] += 1;
  let inTab = live.filter((b) => tripTab(b) === tab);
  if (tab === "past" || tab === "cancelled") inTab = inTab.reverse();
  const totalPages = Math.max(1, Math.ceil(inTab.length / PAGE_SIZE));
  return {
    tab,
    page,
    totalPages,
    counts,
    bookings: inTab.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
  };
}

async function hostListingIds(hostId) {
  return (await Listing.find({ owner: hostId }, { _id: 1, title: 1 }).lean());
}

async function listHostBookings(hostId, { status, listingId, page = 1 } = {}) {
  page = Math.max(1, Number.parseInt(page, 10) || 1);
  await refreshScope({ host: hostId });
  const filter = { host: hostId };
  if (status) {
    if (!Booking.STATUSES.includes(status)) throw httpError(400, "Unknown status filter.", "BAD_FILTER");
    filter.status = status;
  }
  const listings = await hostListingIds(hostId);
  if (listingId) {
    if (!isValidObjectId(String(listingId)) || !listings.some((l) => l._id.equals(listingId))) {
      throw httpError(404, "Listing not found.", "NOT_FOUND");
    }
    filter.listing = listingId;
  }
  const total = await Booking.countDocuments(filter);
  const bookings = await Booking.find(filter)
    .populate("listing")
    .populate("guest", "username")
    .sort({ checkIn: -1, createdAt: -1 })
    .skip((page - 1) * PAGE_SIZE)
    .limit(PAGE_SIZE);
  return {
    bookings: bookings.filter((b) => b.listing),
    listings,
    page,
    totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    filters: { status: status || "", listingId: listingId ? String(listingId) : "" },
  };
}

// Host stats in one aggregation. Earnings exclude service fee and tax:
//   confirmed/completed: nightly after discount + cleaning
//   cancelled after confirmation: (nightly + cleaning) - (refunded nightly + refunded cleaning)
async function hostStats(hostId, { listingId } = {}) {
  const match = { host: hostId instanceof mongoose.Types.ObjectId ? hostId : new mongoose.Types.ObjectId(String(hostId)) };
  if (listingId) match.listing = new mongoose.Types.ObjectId(String(listingId));
  const now = clock.now();
  const nightlyPlusCleaning = {
    $add: [{ $ifNull: ["$pricing.nightlyAfterDiscountPaise", 0] }, { $ifNull: ["$pricing.cleaningFeePaise", 0] }],
  };
  const [row] = await Booking.aggregate([
    { $match: match },
    {
      $addFields: {
        _today: {
          $dateToString: { date: now, format: "%Y-%m-%d", timezone: { $ifNull: ["$listingTimezone", config.DEFAULT_TIMEZONE] } },
        },
      },
    },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        upcoming: {
          $sum: {
            $cond: [{ $and: [{ $in: ["$status", ["pending_hold", "confirmed"]] }, { $gt: ["$checkIn", "$_today"] }] }, 1, 0],
          },
        },
        current: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$status", "confirmed"] }, { $lte: ["$checkIn", "$_today"] }, { $gt: ["$checkOut", "$_today"] }] },
              1,
              0,
            ],
          },
        },
        completed: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } },
        cancelled: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] } },
        earningsPaise: {
          $sum: {
            $switch: {
              branches: [
                { case: { $in: ["$status", ["confirmed", "completed"]] }, then: nightlyPlusCleaning },
                {
                  case: { $and: [{ $eq: ["$status", "cancelled"] }, { $eq: [{ $type: "$confirmedAt" }, "date"] }] },
                  then: {
                    $subtract: [
                      nightlyPlusCleaning,
                      { $add: [{ $ifNull: ["$refund.nightlyPaise", 0] }, { $ifNull: ["$refund.cleaningPaise", 0] }] },
                    ],
                  },
                },
              ],
              default: 0,
            },
          },
        },
      },
    },
  ]);
  return row
    ? { total: row.total, upcoming: row.upcoming, current: row.current, completed: row.completed, cancelled: row.cancelled, earningsPaise: row.earningsPaise }
    : { total: 0, upcoming: 0, current: 0, completed: 0, cancelled: 0, earningsPaise: 0 };
}

// Per-listing booking counts and host earnings in one aggregation (My Listings page).
async function listingStatsForHost(hostId) {
  const rows = await Booking.aggregate([
    { $match: { host: new mongoose.Types.ObjectId(String(hostId)), status: { $in: ["confirmed", "completed"] } } },
    {
      $group: {
        _id: "$listing",
        bookingCount: { $sum: 1 },
        earningsPaise: {
          $sum: { $add: [{ $ifNull: ["$pricing.nightlyAfterDiscountPaise", 0] }, { $ifNull: ["$pricing.cleaningFeePaise", 0] }] },
        },
      },
    },
  ]);
  return new Map(rows.map((r) => [String(r._id), r]));
}

async function markConflict(bookingId, reason) {
  const now = clock.now();
  await transition(bookingId, "pending_hold", "conflict", { conflictAt: now, conflictReason: reason });
  await releaseNights(bookingId);
}

module.exports = {
  createHold,
  confirmHold,
  cancelBooking,
  cancellability,
  refundFor,
  completeIfDue,
  refreshStatus,
  completeDueBookings,
  expireDueHolds,
  listGuestTrips,
  listHostBookings,
  hostStats,
  listingStatsForHost,
  tripTab,
  PAGE_SIZE,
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
