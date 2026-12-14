const mongoose = require("mongoose");
const Schema = mongoose.Schema;

// Webhook de-duplication: one document per provider event id (x-razorpay-event-id).
const paymentEventSchema = new Schema({
  provider: { type: String, required: true },
  eventId: { type: String, required: true },
  type: String,
  receivedAt: { type: Date, default: Date.now },
  processedAt: { type: Date, default: null },
});

paymentEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });

module.exports = mongoose.model("PaymentEvent", paymentEventSchema);
