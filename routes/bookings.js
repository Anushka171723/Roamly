const express = require("express");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync");
const { isLoggedIn, validateBooking, loadBookingForParty } = require("../middleware");
const bookingController = require("../controller/bookings");

const party = [isLoggedIn, wrapAsync(loadBookingForParty)];

// Guest Routes
router.get("/", isLoggedIn, wrapAsync(bookingController.getUserBookings));
router.post("/", isLoggedIn, validateBooking, wrapAsync(bookingController.createBooking));

// Host Routes (declared before /:id for clarity)
router.get("/host/bookings", isLoggedIn, wrapAsync(bookingController.getHostBookings));

// Booking-specific routes: only the guest or the host of that booking
router.get("/:id", ...party, wrapAsync(bookingController.getBookingDetails));

module.exports = router;
