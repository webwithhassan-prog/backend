const Plan = require("../models/Plan");
const { clearAll } = require("../middleware/responseCache");

// Seats on a limited-time offer. seats_total null = no seat limit.
const hasSeatLimit = (plan) => !!plan.is_limited && plan.seats_total != null;

const seatsLeft = (plan) =>
  hasSeatLimit(plan) ? Math.max(0, plan.seats_total - (plan.seats_taken || 0)) : null;

const isSoldOut = (plan) => seatsLeft(plan) === 0;

// One seat goes when a purchase completes. Not capped at the total: someone
// who already paid keeps their place even if the last seat went while they
// were on the payment page. A failure here must never undo a paid purchase.
const takeSeat = async (planId) => {
  try {
    const { modifiedCount } = await Plan.updateOne(
      { _id: planId, is_limited: true, seats_total: { $ne: null } },
      { $inc: { seats_taken: 1 } },
    );
    // Visitors see the new count now, not when the cached copy runs out.
    if (modifiedCount) clearAll();
  } catch (err) {
    console.error(`Couldn't take a seat on offer ${planId}:`, err.message);
  }
};

module.exports = { hasSeatLimit, seatsLeft, isSoldOut, takeSeat };
