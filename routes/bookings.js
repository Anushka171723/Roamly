const express = require("express");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync");
const { isLoggedIn, validateBooking, validateCancel, loadBookingForParty, requireGuest } = require("../middleware");
const bookingController = require("../controller/bookings");

// Every booking-specific route: logged in AND guest-or-host of that booking.
const party = [isLoggedIn, wrapAsync(loadBookingForParty)];

// Guest Routes
router.get("/", isLoggedIn, wrapAsync(bookingController.getUserBookings));
router.post("/", isLoggedIn, validateBooking, wrapAsync(bookingController.createBooking));

// Host Routes (declared before /:id for clarity)
router.get("/host/bookings", isLoggedIn, wrapAsync(bookingController.getHostBookings));

// Booking-specific routes: only the guest or the host of that booking
router.get("/:id", ...party, wrapAsync(bookingController.getBookingDetails));
// Checkout (guest only) replaces the interim confirm step from phase 3.
router.get("/:id/checkout", ...party, requireGuest, wrapAsync(bookingController.renderCheckout));
router.post("/:id/checkout", ...party, requireGuest, wrapAsync(bookingController.checkout));

// Razorpay test mode (active only when PAYMENTS_PROVIDER=razorpay and keys are set)
const paymentsController = require("../controller/payments");
router.post("/:id/razorpay/order", ...party, requireGuest, wrapAsync(paymentsController.createOrder));
router.post("/:id/razorpay/verify", ...party, requireGuest, wrapAsync(paymentsController.verify));
router.get("/:id/cancel", ...party, wrapAsync(bookingController.renderCancel));
router.post("/:id/cancel", ...party, validateCancel, wrapAsync(bookingController.cancelBooking));

module.exports = router;
