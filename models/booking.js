const mongoose = require("mongoose");
const Schema = mongoose.Schema;
const { toDateStr } = require("../utils/dates");

const STATUSES = ["pending_hold", "confirmed", "completed", "expired", "conflict", "cancelled"];

// Legacy documents stored checkIn/checkOut as Date (UTC midnight). The getter
// normalises them to YYYY-MM-DD so old data still displays without a migration.
const dateStr = { type: String, required: true, get: toDateStr };

const bookingSchema = new Schema(
  {
    listing: { type: Schema.Types.ObjectId, ref: "Listing", required: true },
    guest: { type: Schema.Types.ObjectId, ref: "User", required: true },
    host: { type: Schema.Types.ObjectId, ref: "User", required: true },

    // Nights occupied: [checkIn, checkOut)
    checkIn: dateStr,
    checkOut: dateStr,
    nights: { type: Number, min: 1 },
    guests: { type: Number, required: true, min: 1, max: 16 },
    listingTimezone: { type: String, default: "Asia/Kolkata" },

    status: { type: String, enum: STATUSES, default: "pending_hold" },
    holdExpiresAt: Date,
    confirmedAt: Date,
    completedAt: Date,
    expiredAt: Date,
    conflictAt: Date,
    conflictReason: String,
    nightsReleasedAt: { type: Date, default: null },

    cancellation: {
      at: Date,
      by: { type: Schema.Types.ObjectId, ref: "User" },
      role: { type: String, enum: ["guest", "host"] },
      reason: { type: String, maxLength: 500 },
    },

    idempotencyKey: String,
    requestHash: String,

    // Snapshots: never recomputed after creation.
    pricing: { type: Schema.Types.Mixed },
    cancellationPolicy: { type: Schema.Types.Mixed },
    refund: { type: Schema.Types.Mixed, default: null },
    payment: { type: Schema.Types.ObjectId, ref: "Payment", default: null },

    specialRequests: { type: String, maxLength: 500 },
  },
  { timestamps: true, toJSON: { getters: true }, toObject: { getters: true } }
);

bookingSchema.index(
  { guest: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }
);
bookingSchema.index({ guest: 1, checkIn: -1 });
bookingSchema.index({ host: 1, checkIn: -1 });
bookingSchema.index({ listing: 1, status: 1, checkOut: 1 });
bookingSchema.index({ status: 1, holdExpiresAt: 1 });
bookingSchema.index({ status: 1, nightsReleasedAt: 1 });

bookingSchema.statics.STATUSES = STATUSES;

const Booking = mongoose.model("Booking", bookingSchema);
module.exports = Booking;
