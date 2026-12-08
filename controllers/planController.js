const Plan = require("../models/Plan");
const { getActiveOffer, applyDiscount } = require("../utils/offerDiscount");
const { availablePlanFilter } = require("../utils/planAvailability");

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
  combo: "Both Combined",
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
  if (!isLimited) return null;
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

// @desc Delete a plan
const deletePlan = async (req, res) => {
  try {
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
  deletePlan,
};
