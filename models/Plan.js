const mongoose = require("mongoose");

const planSchema = new mongoose.Schema(
  {
    product_type: {
      type: String,
      enum: ["dietplan", "workout", "combo"],
      required: true,
    },
    // Any whole number of days the admin chooses — the packages page lists
    // whatever durations exist, so no fixed set lives here.
    duration_days: {
      type: Number,
      required: true,
      min: [1, "Duration must be at least 1 day"],
      max: [3650, "Duration can't be more than 3650 days"],
      validate: {
        validator: Number.isInteger,
        message: "Duration must be a whole number of days",
      },
    },
    price: {
      type: Number,
      required: true,
      min: [0, "Price can't be negative"],
    },
    diet_plans_included: {
      type: Number, // only relevant for 'dietplan' and 'combo' types
      default: null,
    },
    features: {
      type: [String],
      default: [],
    },
    // Shown with the "Most popular" badge on the packages page. When no
    // package of a type is flagged, the middle duration gets the badge.
    is_popular: {
      type: Boolean,
      default: false,
    },
    // Limited-time package (e.g. a 2-3 day special): shown on the packages
    // page with a "Limited offer" badge only between available_from and
    // available_until, and can't be bought outside that window. Empty
    // available_from = from as soon as it's saved.
    is_limited: {
      type: Boolean,
      default: false,
    },
    offer_title: {
      type: String,
      trim: true,
      default: "",
    },
    // Optional "was" price shown crossed out next to the offer price.
    compare_at_price: {
      type: Number,
      default: null,
      min: [0, "Regular price can't be negative"],
    },
    available_from: {
      type: Date,
      default: null,
    },
    available_until: {
      type: Date,
      default: null,
    },
    // Seats on a limited-time package; empty = no limit. One is taken when
    // a purchase completes, and the admin can take or give back seats by
    // hand (sales made outside the website) — see utils/offerSeats.js.
    seats_total: {
      type: Number,
      default: null,
      min: [1, "Seats must be at least 1"],
      validate: {
        validator: (v) => v == null || Number.isInteger(v),
        message: "Seats must be a whole number",
      },
    },
    seats_taken: {
      type: Number,
      default: 0,
      min: 0,
    },
    // A limited-time package also shows on the homepage (off = packages
    // page only).
    show_on_homepage: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Plan", planSchema);
