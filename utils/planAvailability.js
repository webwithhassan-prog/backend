const { isSoldOut } = require("./offerSeats");

// Limited-time packages are only on sale inside their window; regular
// packages always are.

// Mongo filter: regular packages, plus limited ones live right now.
const availablePlanFilter = (now = new Date()) => ({
  $or: [
    { is_limited: { $ne: true } },
    {
      $and: [
        { $or: [{ available_from: null }, { available_from: { $lte: now } }] },
        { available_until: { $gt: now } },
      ],
    },
  ],
});

const isPlanAvailable = (plan, now = new Date()) => {
  if (!plan.is_limited) return true;
  if (plan.available_from && plan.available_from > now) return false;
  return !!plan.available_until && plan.available_until > now;
};

// Message for checkout when a limited package can't be bought (yet / any more).
const unavailablePlanMessage = (plans, now = new Date()) => {
  const bad = plans.find((p) => !isPlanAvailable(p, now));
  if (!bad) {
    return plans.some(isSoldOut) ? "Sorry, all seats for this offer are taken" : null;
  }
  return bad.available_from && bad.available_from > now
    ? "This limited-time offer hasn't started yet"
    : "This limited-time offer has ended";
};

module.exports = { availablePlanFilter, isPlanAvailable, unavailablePlanMessage };
