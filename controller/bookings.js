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

// GET /bookings?tab=upcoming|current|past|cancelled&page=N (guest trips dashboard)
module.exports.getUserBookings = async (req, res) => {
  const trips = await svc.listGuestTrips(req.user._id, { tab: req.query.tab, page: req.query.page });
  res.render("bookings/index", trips);
};

// GET /bookings/:id (guest or host only; enforced by loadBookingForParty)
module.exports.getBookingDetails = async (req, res) => {
  await svc.refreshStatus(req.booking); // lazy expiry/completion
  const booking = await Booking.findById(req.booking._id)
    .populate("listing")
    .populate("guest", "username")
    .populate("host", "username");
  if (!booking.listing) {
    req.flash("error", "This listing is no longer available.");
    return res.redirect("/bookings");
  }
  res.render("bookings/show", { booking, bookingRole: req.bookingRole, check: svc.cancellability(booking) });
};

// POST /bookings/:id/confirm (guest only). Interim step until checkout (phase 6).
module.exports.confirmBooking = async (req, res) => {
  const { booking, already } = await svc.confirmHold(req.booking._id, req.user._id);
  req.flash("success", already ? "This booking is already confirmed." : "Booking confirmed!");
  res.redirect(303, `/bookings/${booking._id}`);
};

// GET /bookings/:id/cancel: refund preview from the booking's own snapshots.
module.exports.renderCancel = async (req, res) => {
  const booking = await svc.refreshStatus(req.booking);
  await booking.populate("listing");
  const check = svc.cancellability(booking);
  const refund = check.allowed ? svc.refundFor(booking, req.bookingRole, check.today) : null;
  res.render("bookings/cancel", { booking, check, refund, bookingRole: req.bookingRole });
};

// POST /bookings/:id/cancel (guest or host, before the check-in day)
module.exports.cancelBooking = async (req, res) => {
  const booking = await svc.cancelBooking(req.booking._id, {
    userId: req.user._id,
    role: req.bookingRole,
    reason: req.body.reason,
  });
  const { formatPaise } = require("../utils/money");
  const refund = booking.refund ? booking.refund.totalPaise : 0;
  req.flash("success", `Booking cancelled. Refund: ${formatPaise(refund)}.`);
  res.redirect(303, `/bookings/${booking._id}`);
};

// GET /bookings/host/bookings?status=&listingId=&page= (host dashboard)
module.exports.getHostBookings = async (req, res) => {
  const { status, listingId, page } = req.query;
  const result = await svc.listHostBookings(req.user._id, { status: status || undefined, listingId: listingId || undefined, page });
  const stats = await svc.hostStats(req.user._id, { listingId: result.filters.listingId || undefined });
  res.render("bookings/host", { ...result, stats, statuses: Booking.STATUSES });
};
