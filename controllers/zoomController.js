const Booking = require("../models/Booking");
const Client = require("../models/Client");
const Class = require("../models/Class");

// @desc Logged-in client joins via booking ID (protected redirect)
const joinViaBooking = async (req, res) => {
  try {
    const booking = await Booking.findById(req.params.bookingId).populate(
      "class_ref",
    );

    if (!booking) return res.status(404).send("Booking not found");
    if (
      booking.client_ref.toString() !== req.user.client_id?.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).send("Not your booking");
    }
    if (booking.status !== "booked") {
      return res.status(403).send("Booking is not active");
    }

    const client = await Client.findById(booking.client_ref);
    if (!client || client.status !== "active") {
      return res.status(403).send("Subscription not active");
    }

    const session = booking.class_ref;
    if (!session || !session.zoom_join_url) {
      return res.status(404).send("Zoom link not available");
    }

    return res.redirect(302, session.zoom_join_url);
  } catch (err) {
    res.status(500).send(err.message);
  }
};

// Checks a client may join a class and returns its Zoom link:
// { url } or { status, message }.
const classJoinFor = async (client, classId) => {
  if (!client) return { status: 404, message: "Client not found" };
  // The saved status can still say "active" after the plan's end date,
  // so the end date is checked too.
  const expired =
    !client.access_expires_at || new Date(client.access_expires_at) <= new Date();
  if (client.status !== "active" || expired)
    return { status: 403, message: "Subscription not active" };
  if (!client.has_workout)
    return { status: 403, message: "Workout package not active" };

  const classDoc = await Class.findById(classId);
  if (!classDoc) return { status: 404, message: "Class not found" };
  if (classDoc.status === "cancelled")
    return { status: 403, message: "This class has been cancelled" };
  if (!classDoc.zoom_join_url)
    return { status: 404, message: "Zoom link not available yet" };

  // First class ever — ticks the first-week checklist.
  if (!client.first_class_joined_at) {
    await Client.updateOne(
      { _id: client._id, first_class_joined_at: null },
      { $set: { first_class_joined_at: new Date() } },
    );
  }
  return { url: classDoc.zoom_join_url };
};

// @desc Client joins a class directly (no booking needed) — for clients with an active
// Workout package. Verified via client_id query param since this is a plain browser
// navigation link and can't carry an Authorization header. Kept for pages
// loaded before the dashboard switched to joinLinkForClass below.
const joinViaClass = async (req, res) => {
  try {
    const { classId } = req.params;
    const { client_id } = req.query;

    if (!client_id) return res.status(400).send("Missing client_id");

    const client = await Client.findById(client_id);
    const result = await classJoinFor(client, classId);
    if (!result.url) return res.status(result.status).send(result.message);
    return res.redirect(302, result.url);
  } catch (err) {
    res.status(500).send(err.message);
  }
};

// @desc The dashboard's Join button: the logged-in client's Zoom link as
// JSON. The button used to send the whole browser tab to this server,
// which then redirected it to Zoom; when that connection dropped at class
// time the client was left on a browser "connection was reset" page with
// nothing to retry. Fetched in the background like the rest of the
// dashboard, the page can retry and show a message, and the tab goes
// straight to Zoom.
const joinLinkForClass = async (req, res) => {
  try {
    const client = await Client.findOne({ user_ref: req.user._id });
    const result = await classJoinFor(client, req.params.classId);
    if (!result.url) return res.status(result.status).json({ message: result.message });
    res.set("Cache-Control", "no-store");
    return res.json({ join_url: result.url });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const normalizeDigits = (str) => (str || "").replace(/\D/g, "");

// Numbers saved before the country-code picker existed have no "+<dial>"
// prefix; numbers saved after it always do. An exact-string match would
// silently break lookup for every pre-existing client, so this compares by
// trailing digits instead — whichever number is shorter just needs to match
// the end of the longer one, covering a country code present on only one
// side. The length floor keeps a handful of stray digits from matching by
// coincidence; real phone numbers are always well past it.
const phoneNumbersMatch = (a, b) => {
  const na = normalizeDigits(a);
  const nb = normalizeDigits(b);
  if (na.length < 7 || nb.length < 7) return false;
  return na.endsWith(nb) || nb.endsWith(na);
};

// @desc Access via name + number lookup (no login required)
const joinViaLookup = async (req, res) => {
  const { name, phone_number, class_id } = req.body;

  if (
    typeof name !== "string" ||
    typeof phone_number !== "string" ||
    typeof class_id !== "string" ||
    !name.trim() ||
    !phone_number.trim()
  ) {
    return res.status(400).json({ message: "Name and phone number are required" });
  }

  try {
    const candidates = await Client.find({ name });
    const client = candidates.find((c) =>
      phoneNumbersMatch(c.phone_number, phone_number),
    );
    if (!client) {
      return res.status(404).json({ message: "No matching client found" });
    }

    // Same checks as the dashboard's Join button. This only checked the
    // saved status, so a client whose plan had ended (status not yet
    // flipped) or who has a Dietplan only could still get the class link.
    const result = await classJoinFor(client, class_id);
    if (!result.url) {
      return res.status(result.status).json({ message: result.message });
    }
    res.set("Cache-Control", "no-store");
    return res.json({ join_url: result.url });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

module.exports = { joinViaBooking, joinViaClass, joinLinkForClass, joinViaLookup };
