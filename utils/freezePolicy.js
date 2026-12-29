// How many times a client may be frozen, by the length of the plan they're
// on. Counted per plan: a new plan starts with its full number again. A
// freeze has no set length; it lasts until an admin resumes the client.
const FREEZE_RULES = [
  { min_days: 365, freezes: 7 },
  { min_days: 90, freezes: 3 },
];

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
// Plan ends are set by calendar date, so a clock change can put a plan's
// worked-out start an hour or so off.
const START_SLACK_MS = 2 * 60 * 60 * 1000;

const freezesFor = (days) =>
  FREEZE_RULES.find((r) => days >= r.min_days)?.freezes || 0;

// The plans the client is on now (when frozen: at the moment of freezing).
// A renewal bought early counts once it starts. Besides purchases there is
// manual_plan, for clients whose days an admin added by hand.
const runningPlans = (client, now) => {
  const at = client.frozen_at ? new Date(client.frozen_at) : now;
  const plans = [];
  for (const p of client.active_plans || []) {
    if (!p.expires_at || !p.duration_days) continue;
    const end = new Date(p.expires_at).getTime();
    const start = end - p.duration_days * ONE_DAY_MS;
    if (end > at && start - START_SLACK_MS <= at) {
      plans.push({ id: String(p._id), days: p.duration_days });
    }
  }
  const manual = client.manual_plan;
  if (manual?.days && manual.ends_at && new Date(manual.ends_at) > at) {
    plans.push({ id: manual.id, days: manual.days, manual: true });
  }
  return plans;
};

// What the policy allows this client. plan_days is null when the plan's
// length isn't known (an older client added by hand).
const freezeInfo = (client, now = new Date()) => {
  const running = runningPlans(client, now);
  let best = null;
  for (const plan of running) {
    const limit = freezesFor(plan.days);
    const used = (client.freeze_log || []).filter((f) =>
      f.plans.includes(plan.id),
    ).length;
    const left = Math.max(0, limit - used);
    if (!best || left > best.left || (left === best.left && plan.days > best.plan_days)) {
      best = { plan_days: plan.days, limit, used, left };
    }
  }
  return {
    ...(best || { plan_days: null, limit: 0, used: 0, left: 0 }),
    manual_days: running.find((p) => p.manual)?.days ?? null,
  };
};

// Why this client can't be frozen, or null if they can.
const freezeRefusal = (client, now = new Date()) => {
  const info = freezeInfo(client, now);
  if (info.plan_days === null) {
    return "This client's plan length isn't known. Set it in Edit details first.";
  }
  if (!info.limit) {
    return `Freezing isn't available on a ${info.plan_days}-day plan. It starts from ${FREEZE_RULES.at(-1).min_days} days.`;
  }
  if (!info.left) {
    return `All ${info.limit} freezes of this ${info.plan_days}-day plan are used.`;
  }
  return null;
};

// The record of one freeze. It counts for every plan running at the time,
// so two plans bought together don't give twice the freezes.
const freezeEntry = (client, now = new Date()) => ({
  at: now,
  plans: runningPlans(client, now).map((p) => p.id),
});

module.exports = { freezeInfo, freezeRefusal, freezeEntry };
