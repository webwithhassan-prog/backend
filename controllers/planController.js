const Plan = require("../models/Plan");
const { getActiveOffer, applyDiscount } = require("../utils/offerDiscount");
const { availablePlanFilter } = require("../utils/planAvailability");
const { seatsLeft } = require("../utils/offerSeats");
const Payment = require("../models/Payment");

// @desc Get all plans (public) — each plan includes any currently active
// discount so the pricing page can show it without a second request
const getPublicPlans = async (req, res) => {
  try {
    // Limited-time packages only while their window is open.
    const plans = await Plan.find(availablePlanFilter());
    const withDiscounts = await Promise.all(
      plans.map(async (plan) => {
        const { percent: discount_percent, endsAt } = await getActiveOffer(plan.product_type);
        return {
          ...plan.toObject(),
          discount_percent,
          discounted_price: applyDiscount(plan.price, discount_percent),
          // When a limited-time offer ends — the site drops the discount
          // then, even on a page loaded earlier.
          discount_ends_at: endsAt,
          // null = no seat limit; 0 = shown as sold out.
          seats_left: seatsLeft(plan),
        };
      }),
    );
    res.json(withDiscounts);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// @desc Get all plans (admin)
const getPlans = async (req, res) => {
  try {
    const plans = await Plan.find();
    res.json(plans);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const TYPE_LABELS = {
  dietplan: "Customized Dietplan",
  workout: "Home Workouts",
  combo: "Workout + Dietplan",
};

// The packages page shows one card per type + duration, so a second plan
// with the same pair would never be reachable — refuse it up front.
// Limited-time packages have their own section, so they're never duplicates.
const findDuplicate = (product_type, duration_days, excludeId, isLimited) =>
  isLimited
    ? null
    : Plan.findOne({
        product_type,
        duration_days: Number(duration_days),
        is_limited: { $ne: true },
        ...(excludeId && { _id: { $ne: excludeId } }),
      });

// Checks and normalises the limited-time fields; returns an error message
// or null. `current` is the saved plan when editing.
const prepareLimitedFields = (body, current) => {
  const isLimited = body.is_limited ?? current?.is_limited ?? false;
  for (const k of ["available_from", "available_until"]) {
    if (body[k] === undefined) continue;
    if (body[k] === null || body[k] === "") {
      body[k] = null;
    } else {
      const d = new Date(body[k]);
      if (Number.isNaN(d.getTime())) return "Enter a valid date and time";
      body[k] = d;
    }
  }
  if (body.compare_at_price === "" ) body.compare_at_price = null;
  if (body.seats_total === "") body.seats_total = null;
  // The count only moves through purchases, the seat buttons, or a reset —
  // a form opened before a sale must not put the old number back.
  delete body.seats_taken;
  if (body.reset_seats === true) body.seats_taken = 0;
  delete body.reset_seats;
  if (!isLimited) {
    body.seats_total = null;
    return null;
  }
  const from = body.available_from !== undefined ? body.available_from : current?.available_from;
  const until = body.available_until !== undefined ? body.available_until : current?.available_until;
  if (!until) return "Choose when the limited-time offer ends";
  if (from && until <= from) return "The offer must end after it starts";
  return null;
};

const duplicateMessage = (product_type, duration_days) =>
  `A ${TYPE_LABELS[product_type] || product_type} package for ${duration_days} days already exists — edit that one instead.`;

const sendPlanError = (res, err) => {
  if (err.name === "ValidationError" || err.name === "CastError") {
    const first = err.errors ? Object.values(err.errors)[0] : null;
    return res.status(400).json({ message: first?.message || err.message });
  }
  res.status(500).json({ message: err.message });
};

// @desc Create a plan
const createPlan = async (req, res) => {
  try {
    const { product_type, duration_days } = req.body;
    const limitedError = prepareLimitedFields(req.body, null);
    if (limitedError) return res.status(400).json({ message: limitedError });
    if (await findDuplicate(product_type, duration_days, null, !!req.body.is_limited)) {
      return res
        .status(400)
        .json({ message: duplicateMessage(product_type, duration_days) });
    }
    const plan = await Plan.create(req.body);
    res.status(201).json(plan);
  } catch (err) {
    sendPlanError(res, err);
  }
};

// @desc Update a plan
const updatePlan = async (req, res) => {
  try {
    const existing = await Plan.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: "Plan not found" });

    const product_type = req.body.product_type ?? existing.product_type;
    const duration_days = req.body.duration_days ?? existing.duration_days;
    const limitedError = prepareLimitedFields(req.body, existing);
    if (limitedError) return res.status(400).json({ message: limitedError });
    const isLimited = req.body.is_limited ?? existing.is_limited;
    if (await findDuplicate(product_type, duration_days, existing._id, !!isLimited)) {
      return res
        .status(400)
        .json({ message: duplicateMessage(product_type, duration_days) });
    }

    const plan = await Plan.findByIdAndUpdate(req.params.id, req.body, {
      returnDocument: "after",
      runValidators: true,
    });
    res.json(plan);
  } catch (err) {
    sendPlanError(res, err);
  }
};

// @desc Take one seat off a limited-time offer by hand (someone who paid
// outside the website), or give one back. Body: { action: "take" | "give" }
const adjustSeats = async (req, res) => {
  const { action } = req.body || {};
  if (action !== "take" && action !== "give") {
    return res.status(400).json({ message: "action must be take or give" });
  }
  try {
    // The limits are part of the update itself, so two clicks (or a click
    // and a sale) at once can't go past them.
    const plan = await Plan.findOneAndUpdate(
      {
        _id: req.params.id,
        is_limited: true,
        seats_total: { $ne: null },
        ...(action === "take"
          ? { $expr: { $lt: [{ $ifNull: ["$seats_taken", 0] }, "$seats_total"] } }
          : { seats_taken: { $gt: 0 } }),
      },
      { $inc: { seats_taken: action === "take" ? 1 : -1 } },
      { returnDocument: "after" },
    );
    if (plan) return res.json(plan);
    const existing = await Plan.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: "Plan not found" });
    return res.status(400).json({
      message:
        seatsLeft(existing) === null
          ? "This offer has no seat limit"
          : action === "take"
            ? "No seats left to take"
            : "No seats have been taken yet",
    });
  } catch (err) {
    sendPlanError(res, err);
  }
};

// @desc Delete a plan
const deletePlan = async (req, res) => {
  try {
    // Confirming a manual payment needs its package.
    const waiting = await Payment.countDocuments({
      plan_ref: req.params.id,
      gateway: "manual",
      status: "pending",
    });
    if (waiting > 0) {
      return res.status(400).json({
        message: `${waiting} manual payment${waiting === 1 ? " is" : "s are"} waiting for this package — confirm or reject ${waiting === 1 ? "it" : "them"} first.`,
      });
    }
    const plan = await Plan.findByIdAndDelete(req.params.id);
    if (!plan) return res.status(404).json({ message: "Plan not found" });
    res.json({ message: "Plan removed" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

module.exports = {
  getPublicPlans,
  getPlans,
  createPlan,
  updatePlan,
  adjustSeats,
  deletePlan,
};
