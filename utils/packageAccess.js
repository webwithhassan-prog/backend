// A client's access has two parts, Dietplan and Home Workouts, switched on
// by has_dietplan / has_workout, with one overall end (access_expires_at).
// Each purchase is also recorded in active_plans with its own end date, so
// the days of each part are known separately: a combo covers both parts.
//
// Without that split, a part stayed on long after its days were over: a
// client whose combo had ended and who then bought Home Workouts only got
// the Dietplan back too, and buying workouts while a combo was still
// running stretched the Dietplan to the workouts' end.

const PARTS = [
  {
    flag: "has_dietplan",
    covers: (type) => type === "dietplan" || type === "combo",
  },
  {
    flag: "has_workout",
    covers: (type) => type === "workout" || type === "combo",
  },
];

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// Latest end of the client's purchases matching `covers`, or null.
const purchasedEnd = (client, covers) => {
  let end = null;
  for (const p of client.active_plans || []) {
    if (!p.expires_at || !covers(p.product_type)) continue;
    const e = new Date(p.expires_at);
    if (!end || e > end) end = e;
  }
  return end;
};

const runningAccessEnd = (client, now) => {
  const end = client.access_expires_at ? new Date(client.access_expires_at) : null;
  return end && end > now ? end : null;
};

// Days an admin added by hand run past every purchase's end.
const hasAdminDays = (client, now) => {
  const accessEnd = runningAccessEnd(client, now);
  if (!accessEnd) return false;
  const allEnd = purchasedEnd(client, () => true);
  return !allEnd || accessEnd > allEnd;
};

// Where a newly bought plan's days start: after the days the client still
// has of the same part(s), otherwise now. A part switched on by an admin
// (no purchase of it), or with days an admin added, counts until the
// overall end, as before — renewing early never loses days already paid
// for. Buying workouts while only a Dietplan runs now starts the workouts
// today instead of after the Dietplan ends.
const startForPlan = (client, productType, now = new Date()) => {
  const accessEnd = runningAccessEnd(client, now);
  const adminDays = hasAdminDays(client, now);
  let start = now;
  for (const part of PARTS) {
    if (!part.covers(productType)) continue;
    let end = purchasedEnd(client, part.covers);
    if (client[part.flag] && accessEnd && (!end || adminDays)) {
      end = !end || accessEnd > end ? accessEnd : end;
    }
    if (end && end > start) start = end;
  }
  return start;
};

// Switches off each part whose days are over; returns true if any changed.
// - atPurchase: when nothing is running any more, both parts go off, so
//   the purchase being granted decides alone what the client gets.
// - Otherwise a part goes off once all its purchases have ended (in the
//   last day, so a part an admin switched back on by hand later is left
//   alone), unless an admin added days that still run.
// A frozen account is left as it is: its days don't count.
const endFinishedParts = (
  client,
  { now = new Date(), atPurchase = false, recentMs = ONE_DAY_MS } = {},
) => {
  if (client.frozen_at) return false;
  const accessEnd = runningAccessEnd(client, now);
  let changed = false;

  if (!accessEnd) {
    if (!atPurchase) return false;
    for (const part of PARTS) {
      if (client[part.flag]) {
        client[part.flag] = false;
        changed = true;
      }
    }
    return changed;
  }

  if (hasAdminDays(client, now)) return false;
  for (const part of PARTS) {
    if (!client[part.flag]) continue;
    const end = purchasedEnd(client, part.covers);
    if (end && end <= now && now - end <= recentMs) {
      client[part.flag] = false;
      changed = true;
    }
  }
  return changed;
};

// Background job: switches off the part of every client whose purchase of
// it ended in the last day, while the rest of their access runs on.
const runPackagePartExpiry = async () => {
  const Client = require("../models/Client");
  const now = new Date();
  const candidates = await Client.find({
    frozen_at: null,
    access_expires_at: { $gt: now },
    $or: [{ has_dietplan: true }, { has_workout: true }],
    active_plans: {
      $elemMatch: { expires_at: { $gt: new Date(now - ONE_DAY_MS), $lte: now } },
    },
  });

  let updated = 0;
  for (const client of candidates) {
    if (endFinishedParts(client, { now })) {
      await client.save();
      updated += 1;
    }
  }
  if (updated > 0) {
    console.log(`Package expiry: ended a finished part for ${updated} client(s)`);
  }
};

module.exports = { startForPlan, endFinishedParts, runPackagePartExpiry };
