const Booking = require("../models/booking");
const Listing = require("../models/listing");

// Create a new booking
module.exports.createBooking = async (req, res) => {
  try {
    console.log("📝 Booking Request Received:");
    console.log("Body:", req.body);
    console.log("User:", req.user ? req.user._id : "Not logged in");
    
    const { listingId, checkIn, checkOut, guests } = req.body;
    
    // Validate required fields
    if (!listingId || !checkIn || !checkOut || !guests) {
      console.log("❌ Missing required fields");
      req.flash("error", "Please fill in all booking details!");
      return res.redirect("/listings");
    }
    
    // Get listing details
    const listing = await Listing.findById(listingId).populate("owner");
    
    if (!listing) {
      console.log("❌ Listing not found:", listingId);
      req.flash("error", "Listing not found!");
      return res.redirect("/listings");
    }
    
    console.log("✅ Listing found:", listing.title);
    
    // Prevent owner from booking their own property
    if (listing.owner._id.equals(req.user._id)) {
      console.log("❌ Owner trying to book own property");
      req.flash("error", "You cannot book your own property!");
      return res.redirect(`/listings/${listingId}`);
    }
    
    // Validate dates
    const checkInDate = new Date(checkIn);
    const checkOutDate = new Date(checkOut);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    console.log("📅 Dates:", { checkIn: checkInDate, checkOut: checkOutDate, today });
    
    if (checkInDate < today) {
      console.log("❌ Check-in date in past");
      req.flash("error", "Check-in date cannot be in the past!");
      return res.redirect(`/listings/${listingId}`);
    }
    
    if (checkOutDate <= checkInDate) {
      console.log("❌ Check-out before check-in");
      req.flash("error", "Check-out date must be after check-in date!");
      return res.redirect(`/listings/${listingId}`);
    }
    
    // Check availability (no overlapping bookings)
    const overlappingBookings = await Booking.find({
      listing: listingId,
      status: { $in: ["confirmed", "pending"] },
      $or: [
        { checkIn: { $lte: checkOutDate }, checkOut: { $gte: checkInDate } }
      ]
    });
    
    if (overlappingBookings.length > 0) {
      console.log("❌ Dates not available");
      req.flash("error", "These dates are not available!");
      return res.redirect(`/listings/${listingId}`);
    }
    
    console.log("✅ Dates available");
    
    // Create booking
    const newBooking = new Booking({
      listing: listingId,
      guest: req.user._id,
      host: listing.owner._id,
      checkIn: checkInDate,
      checkOut: checkOutDate,
      guests: parseInt(guests),
      nightlyRate: listing.price,
      status: "confirmed"
    });
    
    console.log("💾 Saving booking...");
    await newBooking.save();
    console.log("✅ Booking saved:", newBooking._id);
    
    req.flash("success", "Booking confirmed successfully!");
    res.redirect(`/bookings/${newBooking._id}`);
  } catch (error) {
    console.error("❌ Booking error:", error);
    console.error("Error stack:", error.stack);
    req.flash("error", "Something went wrong with your booking! Error: " + error.message);
    res.redirect("/listings");
  }
};

// Get all bookings for current user (guest view)
module.exports.getUserBookings = async (req, res) => {
  try {
    console.log("📋 Fetching bookings for user:", req.user._id);
    const bookings = await Booking.find({ guest: req.user._id })
      .populate("listing")
      .sort({ createdAt: -1 });
    
    console.log(`✅ Found ${bookings.length} bookings`);
    res.render("bookings/index", { bookings });
  } catch (error) {
    console.error("❌ Error fetching bookings:", error);
    req.flash("error", "Could not load bookings!");
    res.redirect("/listings");
  }
};

// Get single booking details
module.exports.getBookingDetails = async (req, res) => {
  try {
    const { id } = req.params;
    const booking = await Booking.findById(id)
      .populate("listing")
      .populate("guest")
      .populate("host");
    
    if (!booking) {
      req.flash("error", "Booking not found!");
      return res.redirect("/bookings");
    }
    
    // Check authorization (guest or host can view)
    if (!booking.guest._id.equals(req.user._id) && !booking.host._id.equals(req.user._id)) {
      req.flash("error", "You don't have permission to view this booking!");
      return res.redirect("/bookings");
    }
    
    res.render("bookings/show", { booking });
  } catch (error) {
    console.error("Error fetching booking:", error);
    req.flash("error", "Could not load booking details!");
    res.redirect("/bookings");
  }
};

// Cancel a booking (guest only)
module.exports.cancelBooking = async (req, res) => {
  try {
    const { id } = req.params;
    const booking = await Booking.findById(id);
    
    if (!booking) {
      req.flash("error", "Booking not found!");
      return res.redirect("/bookings");
    }
    
    // Check if user is the guest
    if (!booking.guest.equals(req.user._id)) {
      req.flash("error", "You don't have permission to cancel this booking!");
      return res.redirect("/bookings");
    }
    
    // Check if already cancelled
    if (booking.status === "cancelled") {
      req.flash("error", "This booking is already cancelled!");
      return res.redirect(`/bookings/${id}`);
    }
    
    // Check if booking has already started
    const today = new Date();
    if (booking.checkIn < today) {
      req.flash("error", "Cannot cancel a booking that has already started!");
      return res.redirect(`/bookings/${id}`);
    }
    
    // Update booking status
    booking.status = "cancelled";
    booking.cancelledAt = new Date();
    booking.cancelledBy = req.user._id;
    await booking.save();
    
    req.flash("success", "Booking cancelled successfully!");
    res.redirect(`/bookings/${id}`);
  } catch (error) {
    console.error("Error cancelling booking:", error);
    req.flash("error", "Could not cancel booking!");
    res.redirect("/bookings");
  }
};

// Get all bookings for host's properties
module.exports.getHostBookings = async (req, res) => {
  try {
    const bookings = await Booking.find({ host: req.user._id })
      .populate("listing")
      .populate("guest")
      .sort({ createdAt: -1 });
    
    // Calculate statistics
    // Total Bookings: All bookings regardless of status
    const totalBookings = bookings.length;
    
    // Active Bookings: Confirmed bookings that haven't ended yet
    const today = new Date();
    today.setHours(0, 0, 0, 0); // Start of today
    const activeBookings = bookings.filter(b => {
      return b.status === "confirmed" && b.checkOut >= today;
    }).length;
    
    // Cancelled Bookings: All cancelled reservations
    const cancelledBookings = bookings.filter(b => b.status === "cancelled").length;
    
    // Total Revenue: Only from non-cancelled bookings
    const nonCancelledBookings = bookings.filter(b => b.status !== "cancelled");
    const totalRevenue = nonCancelledBookings.reduce((sum, b) => sum + b.totalPrice, 0);
    
    res.render("bookings/host", { 
      bookings, 
      stats: {
        totalRevenue,
        totalBookings,
        cancelledBookings,
        activeBookings
      }
    });
  } catch (error) {
    console.error("Error fetching host bookings:", error);
    req.flash("error", "Could not load bookings!");
    res.redirect("/listings");
  }
};
