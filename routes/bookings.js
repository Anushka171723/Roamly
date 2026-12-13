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
router.post("/:id/confirm", ...party, requireGuest, wrapAsync(bookingController.confirmBooking));
router.get("/:id/cancel", ...party, wrapAsync(bookingController.renderCancel));
router.post("/:id/cancel", ...party, validateCancel, wrapAsync(bookingController.cancelBooking));

module.exports = router;
