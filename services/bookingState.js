// Booking state machine. Every transition is an atomic compare-and-set on the
// current status, so two concurrent actors can never both win.
const Booking = require("../models/booking");

const TRANSITIONS = Object.freeze({
  pending_hold: ["confirmed", "expired", "conflict", "cancelled"],
  confirmed: ["completed", "cancelled"],
  completed: [],
  expired: [],
  conflict: [],
  cancelled: [],
});

// Statuses whose nights must be released.
const RELEASED_STATUSES = ["expired", "conflict", "cancelled"];
// Statuses that legitimately own BookingNight documents.
const NIGHT_OWNING_STATUSES = ["pending_hold", "confirmed", "completed"];

function canTransition(from, to) {
  return Boolean(TRANSITIONS[from] && TRANSITIONS[from].includes(to));
}

// Returns the updated booking, or null if the booking was not in `from`
// (or did not match extraFilter) at the moment of the update.
async function transition(bookingId, from, to, set = {}, extraFilter = {}) {
  if (!canTransition(from, to)) {
    throw new Error(`Illegal booking transition ${from} -> ${to}`);
  }
  return Booking.findOneAndUpdate(
    { _id: bookingId, status: from, ...extraFilter },
    { $set: { status: to, ...set } },
    { new: true }
  );
}

module.exports = { TRANSITIONS, RELEASED_STATUSES, NIGHT_OWNING_STATUSES, canTransition, transition };
