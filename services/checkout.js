// Checkout and refunds orchestration across bookings and payment providers.
const Booking = require("../models/booking");
const Payment = require("../models/payment");
const httpError = require("../utils/httpError");
const bookingSvc = require("./bookings");
const payments = require("./payments");

/**
 * Simulated checkout. The amount always comes from the booking snapshot.
 * Returns { booking, already, payment }.
 */
async function simulatedCheckout(bookingId, guestId, outcome) {
  let booking = await Booking.findById(bookingId);
  if (!booking || !booking.guest.equals(guestId)) throw httpError(404, "Booking not found.", "NOT_FOUND");
  booking = await bookingSvc.expireIfDue(booking); // lazy expiry on confirm
  if (booking.status === "confirmed" || booking.status === "completed") return { booking, already: true };
  if (booking.status === "expired") {
    throw httpError(409, "Your 10-minute hold expired and the dates were released. Please book again.", "HOLD_EXPIRED");
  }
  if (booking.status !== "pending_hold") {
    throw httpError(409, `This booking is ${booking.status} and cannot be paid.`, "INVALID_STATE");
  }

  const provider = payments.providerFor("simulated");
  let payment = await provider.createIntent(booking);
  if (outcome !== "success") {
    payment = await provider.settle(payment, "fail");
    return { booking, already: false, payment, failed: true };
  }
  try {
    payment = await provider.settle(payment, "success");
  } catch (err) {
    if (err.code === "DUPLICATE_SUCCESS") {
      // A concurrent submit already paid; return whatever state the booking is in now.
      return { booking: await Booking.findById(booking._id), already: true };
    }
    throw err;
  }
  return confirmPaidBooking(booking, payment);
}

// Confirm a hold that has a succeeded payment. If the hold expired in the
// meantime, the payment is refunded in full instead (never confirm late).
async function confirmPaidBooking(booking, payment) {
  try {
    const { booking: confirmed, already } = await bookingSvc.confirmHold(booking._id, booking.guest, { paymentId: payment._id });
    return { booking: confirmed, already, payment };
  } catch (err) {
    if (err.code === "HOLD_EXPIRED" || err.code === "INVALID_STATE") {
      await refundLatePayment(payment, "hold expired before payment");
    }
    throw err;
  }
}

async function refundLatePayment(payment, reason) {
  payment.status = "refund_pending";
  await payment.save();
  const provider = payments.providerFor(payment.provider);
  try {
    await provider.refund(payment, payment.amountPaise - payment.refundedPaise(), reason);
  } catch (err) {
    // stays refund_pending for a retry
    console.error("late-payment refund failed:", err.message);
  }
}

// After cancellation, refund the snapshotted refund amount on the booking's payment.
async function refundCancelledBooking(booking) {
  if (!booking.payment || !booking.refund || !(booking.refund.totalPaise > 0)) return null;
  const payment = await Payment.findById(booking.payment);
  if (!payment || !["succeeded", "partially_refunded"].includes(payment.status)) return payment;
  const already = payment.refundedPaise();
  const amount = Math.min(booking.refund.totalPaise, payment.amountPaise) - already;
  if (amount <= 0) return payment;
  const provider = payments.providerFor(payment.provider);
  try {
    return await provider.refund(payment, amount, "booking cancelled");
  } catch (err) {
    payment.status = "refund_pending";
    payment.failureReason = err.message;
    await payment.save();
    return payment;
  }
}

module.exports = { simulatedCheckout, confirmPaidBooking, refundLatePayment, refundCancelledBooking };
