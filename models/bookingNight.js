const mongoose = require("mongoose");
const Schema = mongoose.Schema;

// One document per occupied night. The unique {listing, night} index is THE
// double-booking guarantee: two bookings can never own the same night.
const bookingNightSchema = new Schema({
  listing: { type: Schema.Types.ObjectId, ref: "Listing", required: true },
  night: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // YYYY-MM-DD
  booking: { type: Schema.Types.ObjectId, ref: "Booking", required: true },
  createdAt: { type: Date, default: Date.now },
});

bookingNightSchema.index({ listing: 1, night: 1 }, { unique: true });
bookingNightSchema.index({ booking: 1 });
bookingNightSchema.index({ night: 1, listing: 1 });

module.exports = mongoose.model("BookingNight", bookingNightSchema);
