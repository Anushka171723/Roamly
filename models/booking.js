const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const bookingSchema = new Schema({
  // Relationships
  listing: {
    type: Schema.Types.ObjectId,
    ref: "Listing",
    required: true
  },
  guest: {
    type: Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  host: {
    type: Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  
  // Booking Details
  checkIn: {
    type: Date,
    required: true
  },
  checkOut: {
    type: Date,
    required: true
  },
  guests: {
    type: Number,
    required: true,
    min: 1,
    max: 16
  },
  
  // Pricing
  nightlyRate: {
    type: Number,
    required: true
  },
  numberOfNights: {
    type: Number
  },
  cleaningFee: {
    type: Number,
    default: 0
  },
  serviceFee: {
    type: Number,
    default: 0
  },
  totalPrice: {
    type: Number
  },
  
  // Status
  status: {
    type: String,
    enum: ["pending", "confirmed", "cancelled", "completed"],
    default: "confirmed"
  },
  
  // Additional Info
  specialRequests: {
    type: String,
    maxLength: 500
  },
  
  // Timestamps
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  },
  
  // Cancellation
  cancelledAt: Date,
  cancelledBy: {
    type: Schema.Types.ObjectId,
    ref: "User"
  },
  cancellationReason: String
});

// Indexes for performance
bookingSchema.index({ guest: 1, createdAt: -1 });
bookingSchema.index({ host: 1, createdAt: -1 });
bookingSchema.index({ listing: 1, checkIn: 1, checkOut: 1 });
bookingSchema.index({ status: 1 });

// Pre-save middleware to calculate totals and update timestamp
bookingSchema.pre("save", async function(next) {
  // Calculate on new documents OR when dates/price are modified
  if (this.isNew || this.isModified("checkIn") || this.isModified("checkOut") || this.isModified("nightlyRate")) {
    const nights = Math.ceil((this.checkOut - this.checkIn) / (1000 * 60 * 60 * 24));
    this.numberOfNights = nights;
    
    const subtotal = this.nightlyRate * nights;
    this.cleaningFee = Math.round(this.nightlyRate * 0.1); // 10% cleaning fee
    this.serviceFee = Math.round(subtotal * 0.15); // 15% service fee
    this.totalPrice = subtotal + this.cleaningFee + this.serviceFee;
  }
  
  this.updatedAt = Date.now();
  next();
});

const Booking = mongoose.model("Booking", bookingSchema);
module.exports = Booking;
