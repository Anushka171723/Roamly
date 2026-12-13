const Booking = require("../models/booking");
const svc = require("../services/bookings");

// POST /bookings: create a 10-minute hold. Availability is decided by the
// database (unique night index), not by a read here.
module.exports.createBooking = async (req, res) => {
  const { listingId, checkIn, checkOut, guests, idempotencyKey, specialRequests } = req.body;
  const { booking, replay } = await svc.createHold({
    guestId: req.user._id,
    listingId,
    checkIn,
    checkOut,
    guests,
    idempotencyKey,
    specialRequests,
  });
  req.flash(
    "success",
    replay
      ? "We already have this booking request."
      : "Your dates are held for 10 minutes. Confirm to complete the booking."
  );
  res.redirect(303, `/bookings/${booking._id}`);
};

// Get all bookings for current user (guest view)
module.exports.getUserBookings = async (req, res) => {
  const bookings = await Booking.find({ guest: req.user._id })
    .populate("listing")
    .sort({ createdAt: -1 });
  res.render("bookings/index", { bookings: bookings.filter((b) => b.listing) });
};

// GET /bookings/:id (guest or host only; enforced by loadBookingForParty)
module.exports.getBookingDetails = async (req, res) => {
  await svc.expireIfDue(req.booking);
  const booking = await Booking.findById(req.booking._id)
    .populate("listing")
    .populate("guest", "username")
    .populate("host", "username");
  if (!booking.listing) {
    req.flash("error", "This listing is no longer available.");
    return res.redirect("/bookings");
  }
  res.render("bookings/show", { booking, bookingRole: req.bookingRole });
};

// Get all bookings for host's properties
module.exports.getHostBookings = async (req, res) => {
  const bookings = (
    await Booking.find({ host: req.user._id })
      .populate("listing")
      .populate("guest", "username")
      .sort({ createdAt: -1 })
  ).filter((b) => b.listing);
  const { pricingOf } = require("../utils/bookingView");
  const live = bookings.filter((b) => ["confirmed", "completed"].includes(b.status));
  res.render("bookings/host", {
    bookings,
    stats: {
      totalRevenue: live.reduce((sum, b) => sum + pricingOf(b).totalPaise, 0) / 100,
      totalBookings: bookings.length,
      cancelledBookings: bookings.filter((b) => b.status === "cancelled").length,
      activeBookings: bookings.filter((b) => b.status === "confirmed").length,
    },
  });
};
