const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const PAYMENT_STATUSES = ["created", "succeeded", "failed", "refund_pending", "refunded", "partially_refunded"];

const refundSchema = new Schema(
  {
    amountPaise: { type: Number, required: true, min: 1 },
    providerRefundId: String,
    status: { type: String, enum: ["pending", "processed", "failed"], default: "processed" },
    at: { type: Date, default: Date.now },
    reason: String,
  },
  { _id: false }
);

// Amounts are always taken from the booking's pricing snapshot on the server,
// never from the client.
const paymentSchema = new Schema(
  {
    booking: { type: Schema.Types.ObjectId, ref: "Booking", required: true },
    guest: { type: Schema.Types.ObjectId, ref: "User", required: true },
    provider: { type: String, enum: ["simulated", "razorpay"], required: true },
    status: { type: String, enum: PAYMENT_STATUSES, default: "created" },
    amountPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
    currency: { type: String, default: "INR" },
    providerOrderId: String,
    providerPaymentId: String,
    failureReason: String,
    refunds: { type: [refundSchema], default: [] },
  },
  { timestamps: true }
);

// At most one successful payment per booking (double-submit protection).
paymentSchema.index({ booking: 1 }, { unique: true, partialFilterExpression: { status: "succeeded" } });
paymentSchema.index(
  { provider: 1, providerOrderId: 1 },
  { unique: true, partialFilterExpression: { providerOrderId: { $type: "string" } } }
);
paymentSchema.index(
  { provider: 1, providerPaymentId: 1 },
  { unique: true, partialFilterExpression: { providerPaymentId: { $type: "string" } } }
);

paymentSchema.methods.refundedPaise = function () {
  return this.refunds.filter((r) => r.status !== "failed").reduce((s, r) => s + r.amountPaise, 0);
};

paymentSchema.statics.STATUSES = PAYMENT_STATUSES;

module.exports = mongoose.model("Payment", paymentSchema);
