// Reviews only after a completed stay, one review per booking.
const Booking = require("../models/booking");
const Review = require("../models/review");
const bookingSvc = require("./bookings");

/**
 * The oldest completed, not-yet-reviewed booking this user had at this listing,
 * or null. Completion is derived on read first (lazy update), so a stay whose
 * checkout date has passed counts even if the sweeper has not run.
 */
async function findEligibleBooking(userId, listingId) {
  if (!userId) return null;
  const confirmed = await Booking.find({ guest: userId, listing: listingId, status: "confirmed" });
  for (const b of confirmed) await bookingSvc.completeIfDue(b);

  const completed = await Booking.find({ guest: userId, listing: listingId, status: "completed" }).sort({ checkOut: 1 });
  if (!completed.length) return null;
  const reviewed = await Review.distinct("booking", { booking: { $in: completed.map((b) => b._id) } });
  const reviewedSet = new Set(reviewed.map(String));
  return completed.find((b) => !reviewedSet.has(String(b._id))) || null;
}

module.exports = { findEligibleBooking };
