require("dotenv").config();
const dns = require("dns");
// Render's network can't route outbound IPv6, but Node resolves hosts like
// Gmail's SMTP server to an IPv6 address first, causing ENETUNREACH. This
// forces IPv4 first for every outbound connection app-wide.
dns.setDefaultResultOrder("ipv4first");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const connectDB = require("./config/db");
const { sanitizeMongoInput } = require("./middleware/security");
const { invalidateOnAdminWrite } = require("./middleware/responseCache");
const authRoutes = require("./routes/authRoutes");
const trainerRoutes = require("./routes/trainerRoutes");
const planRoutes = require("./routes/planRoutes");
const ebookRoutes = require("./routes/ebookRoutes");
const clientRoutes = require("./routes/clientRoutes");
const classRoutes = require("./routes/classRoutes");
const bookingRoutes = require("./routes/bookingRoutes");
const applicationRoutes = require("./routes/applicationRoutes");
const contentRoutes = require("./routes/contentRoutes");
const joinRoutes = require("./routes/joinRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const salesRoutes = require("./routes/salesRoutes");
const dayPlanRoutes = require("./routes/dayPlanRoutes");
const timeSlotRoutes = require("./routes/timeSlotRoutes");
const timetableRoutes = require("./routes/timetableRoutes");
const dailyLogRoutes = require("./routes/dailyLogRoutes");
const offerRoutes = require("./routes/offerRoutes");
const couponRoutes = require("./routes/couponRoutes");
const analyticsRoutes = require("./routes/analyticsRoutes");
const testimonialRoutes = require("./routes/testimonialRoutes");
const demoVideoRoutes = require("./routes/demoVideoRoutes");
const transformationVideoRoutes = require("./routes/transformationVideoRoutes");
const currencyRoutes = require("./routes/currencyRoutes");
const customInvoiceRoutes = require("./routes/customInvoiceRoutes");
const settingsRoutes = require("./routes/settingsRoutes");
const courseRoutes = require("./routes/courseRoutes");
const recordedGalleryRoutes = require("./routes/recordedGalleryRoutes");
const heroBannerRoutes = require("./routes/heroBannerRoutes");
const manualPaymentMethodRoutes = require("./routes/manualPaymentMethodRoutes");
const issueReportRoutes = require("./routes/issueReportRoutes");
const reviewRoutes = require("./routes/reviewRoutes");
const adminAlertRoutes = require("./routes/adminAlertRoutes");
const { startJobRunner, cronHandler } = require("./utils/jobRunner");
const { getBootstrap } = require("./controllers/bootstrapController");

const app = express();

// Render sits behind exactly one reverse proxy — without this, req.ip is
// the proxy's address instead of the real visitor IP, breaking IP-based
// country lookups. `true` (trust every hop) was flagged by express-rate-limit
// as a real vulnerability: it also trusts an X-Forwarded-For value a client
// sends itself, letting anyone bypass IP-based rate limiting by just
// changing that header on every request. `1` trusts exactly the one hop
// Render's own load balancer adds, which still yields the real visitor IP
// without trusting anything the client controls.
app.set("trust proxy", 1);

connectDB().then(() => {
  // A local server shares the production database — run it with
  // DISABLE_SCHEDULERS=1 so it doesn't deduct dietplans or send reminder
  // pushes alongside the live one.
  if (process.env.DISABLE_SCHEDULERS === "1") {
    console.log("Schedulers disabled (DISABLE_SCHEDULERS=1)");
    return;
  }
  // Diet plan deduction, class schedule, reminders and cleanup — see
  // utils/jobRunner.js. Automatic Zoom-API rotation is paused (the admin
  // sets the class Zoom link by hand, see timetableController.setZoomLink);
  // utils/zoomLinkRotation.js is left in place, unused, in case it returns.
  startJobRunner();
});

// This API is deliberately consumed cross-origin (the frontend is a
// separate domain), and it serves no HTML — CSP has nothing to protect
// here and would only add noise, so it's turned off; CORP is relaxed so
// the frontend can still read responses normally.
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);
// Only the real frontend (and local dev) ever needs to call this API from a
// browser — a wide-open CORS policy would let any other website's JS make
// authenticated-looking requests here on a visitor's behalf. `!origin` covers
// non-browser callers (curl, server-to-server, Stripe's own webhook POSTs),
// which don't send an Origin header and aren't subject to CORS anyway.
const allowedOrigins = [
  "https://fitnesszone.ltd",
  "https://www.fitnesszone.ltd",
  "http://localhost:5173",
  "http://localhost:5180",
];
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      try {
        if (/\.vercel\.app$/.test(new URL(origin).hostname)) {
          return callback(null, true);
        }
      } catch {
        // Malformed/spoofed Origin header — fall through to reject below.
      }
      callback(new Error("Not allowed by CORS"));
    },
  }),
);
app.use(
  "/api/payments/stripe/webhook",
  express.raw({ type: "application/json" }),
);
app.use(express.json());
app.use(sanitizeMongoInput);
app.use(invalidateOnAdminWrite);

// Controllers answer failures with res.status(500).json({ message }) and
// don't log them, so a broken flow (e.g. reviews failing on a duplicate
// key) only surfaced when a client sent a photo. Log every 5xx reply.
// When the cause is the database being unreachable, the reply is replaced
// with a plain sentence: clients were shown "Operation `users.findOne()`
// buffering timed out after 10000ms" when logging in.
const DB_UNREACHABLE =
  /buffering timed out|server selection|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|MongoNetwork|connection.*(closed|timed out)|before initial connection|topology/i;
app.use((req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500) {
      console.error(
        `[${res.statusCode}] ${req.method} ${req.originalUrl.split("?")[0]}: ${body?.message || ""}`,
      );
      if (DB_UNREACHABLE.test(body?.message)) {
        return json({
          ...body,
          message: "We're having a temporary problem on our side — please try again in a minute.",
        });
      }
    }
    return json(body);
  };
  next();
});

app.get("/", (req, res) => {
  res.send("Fitness Platform API running");
});
// The hosting's cron calls this every 10 minutes (see utils/jobRunner.js).
app.post("/api/cron/run", cronHandler);
// Everything a first page view needs in one request (see bootstrapController).
app.get("/api/public/bootstrap", getBootstrap);
app.use("/api/auth", authRoutes);
app.use("/api/trainers", trainerRoutes);
app.use("/api/plans", planRoutes);
app.use("/api/ebooks", ebookRoutes);
app.use("/api/clients", clientRoutes);
app.use("/api/classes", classRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/applications", applicationRoutes);
app.use("/api/content", contentRoutes);
app.use("/api/join", joinRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/sales", salesRoutes);
app.use("/api/day-plans", dayPlanRoutes);
app.use("/api/time-slots", timeSlotRoutes);
app.use("/api/timetable", timetableRoutes);
app.use("/api/daily-logs", dailyLogRoutes);
app.use("/api/offers", offerRoutes);
app.use("/api/coupons", couponRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/testimonials", testimonialRoutes);
app.use("/api/demo-videos", demoVideoRoutes);
app.use("/api/transformation-videos", transformationVideoRoutes);
app.use("/api/currency", currencyRoutes);
app.use("/api/custom-invoices", customInvoiceRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/courses", courseRoutes);
app.use("/api/recorded-gallery", recordedGalleryRoutes);
app.use("/api/hero-banners", heroBannerRoutes);
app.use("/api/manual-payment-methods", manualPaymentMethodRoutes);
app.use("/api/issues", issueReportRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/admin-alerts", adminAlertRoutes);

// Final safety net — every route above catches and JSON-responds to its own
// errors, but anything that still reaches here (a thrown/rejected error
// Express itself routes via next(err), like a blocked CORS request, or a
// bug in a route that forgot its own try/catch) would otherwise fall through
// to Express's default handler, which — outside NODE_ENV=production —
// renders a full stack trace, including absolute server file paths, as the
// HTTP response body. This keeps that same class of failure from ever
// leaking internals, in any environment.
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err);
  res.status(err.status || 500).json({ message: "Something went wrong" });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
