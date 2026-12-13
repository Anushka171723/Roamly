// Refund calculation from a booking's own snapshots (pricing + policy).
// Phase 3 placeholder: records the cancellation with no money moved. The real
// policy calculation replaces this in task 4.4.
function computeRefund(booking, { role, today, wasPaid }) {
  return {
    computedAt: new Date(),
    role,
    today,
    nightlyPaise: 0,
    cleaningPaise: 0,
    servicePaise: 0,
    taxPaise: 0,
    totalPaise: 0,
    policyName: (booking.cancellationPolicy && booking.cancellationPolicy.name) || null,
    note: wasPaid ? "refund policy not yet applied" : "nothing was paid",
  };
}

module.exports = { computeRefund };
