// Background backstop for lazy status updates. Every step is a compare-and-set
// or idempotent, so several app instances can run it at once.
const Booking = require("../models/booking");
const config = require("../config/booking");
const svc = require("./bookings");
const { RELEASED_STATUSES } = require("./bookingState");

async function sweepOnce() {
  const expired = await svc.expireDueHolds({});
  const completed = await svc.completeDueBookings({});
  // Crash recovery: terminal bookings whose nights were never released.
  const stale = await Booking.find({ status: { $in: RELEASED_STATUSES }, nightsReleasedAt: null }, { _id: 1 }).limit(500);
  for (const b of stale) await svc.releaseNights(b._id);
  return { expired, completed, reconciled: stale.length };
}

let timer = null;

function start(intervalMs = config.SWEEP_INTERVAL_MS) {
  if (timer) return timer;
  timer = setInterval(() => {
    sweepOnce().catch((err) => console.error("booking sweep failed:", err.message));
  }, intervalMs);
  timer.unref();
  return timer;
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { sweepOnce, start, stop };
