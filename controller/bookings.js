const Booking = require("../models/booking");
const svc = require("../services/bookings");
const checkoutSvc = require("../services/checkout");
const payments = require("../services/payments");
const clock = require("../utils/clock");
const httpError = require("../utils/httpError");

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

// GET /bookings/:id/checkout (guest only): snapshot breakdown + hold time left.
module.exports.renderCheckout = async (req, res) => {
  const booking = await svc.refreshStatus(req.booking); // lazy expiry
  if (booking.status !== "pending_hold") {
    req.flash(
      booking.status === "confirmed" ? "success" : "error",
      booking.status === "confirmed"
        ? "This booking is already confirmed."
        : booking.status === "expired"
          ? "Your 10-minute hold expired and the dates were released. Please book again."
          : `This booking is ${booking.status}.`
    );
    return res.redirect(303, `/bookings/${booking._id}`);
  }
  await booking.populate("listing");
  const provider = payments.activeProviderName();
  res.render("bookings/checkout", {
    booking,
    provider,
    remainingSeconds: Math.round((booking.holdExpiresAt.getTime() - clock.now().getTime()) / 1000),
    allowSimulatedFailure: process.env.NODE_ENV !== "production",
    razorpayKeyId: provider === "razorpay" ? process.env.RAZORPAY_KEY_ID : null,
  });
};

// POST /bookings/:id/checkout (simulated provider). The amount is never read from
// the request: it is the booking's pricing snapshot.
module.exports.checkout = async (req, res) => {
  if (payments.activeProviderName() !== "simulated") {
    throw httpError(400, "Use the payment window on the checkout page.", "USE_PROVIDER_CHECKOUT");
  }
  const outcome = req.body.outcome === "fail" && process.env.NODE_ENV !== "production" ? "fail" : "success";
  const result = await checkoutSvc.simulatedCheckout(req.booking._id, req.user._id, outcome);
  if (result.failed) {
    req.flash("error", "Payment failed (simulated). Your dates are still held, so you can try again.");
    return res.redirect(303, `/bookings/${req.booking._id}/checkout`);
  }
  req.flash("success", result.already ? "This booking is already confirmed." : "Payment received. Your booking is confirmed!");
  res.redirect(303, `/bookings/${result.booking._id}`);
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
