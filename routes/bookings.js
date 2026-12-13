const express = require("express");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync");
const { isLoggedIn } = require("../middleware");
const bookingController = require("../controller/bookings");

// Guest Routes
router.get("/", isLoggedIn, wrapAsync(bookingController.getUserBookings));
router.post("/", isLoggedIn, wrapAsync(bookingController.createBooking));
router.get("/:id", isLoggedIn, wrapAsync(bookingController.getBookingDetails));
router.post("/:id/cancel", isLoggedIn, wrapAsync(bookingController.cancelBooking));

// Host Routes
router.get("/host/bookings", isLoggedIn, wrapAsync(bookingController.getHostBookings));

module.exports = router;
