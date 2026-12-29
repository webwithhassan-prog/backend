const mongoose = require('mongoose');

// Unique indexes left behind by older versions of a model. The "reviews"
// collection once held consultation reviews keyed by consultation_ref; the
// current Review model has no such field, so every review saved null there
// and the second one failed with "E11000 duplicate key … consultation_ref".
const STALE_INDEXES = [{ collection: 'reviews', index: 'consultation_ref_1' }];

const dropStaleIndexes = async (db) => {
  for (const { collection, index } of STALE_INDEXES) {
    try {
      await db.collection(collection).dropIndex(index);
      console.log(`Dropped stale index ${collection}.${index}`);
    } catch (err) {
      // Already gone (or the collection doesn't exist yet) — nothing to do.
      if (err.codeName !== 'IndexNotFound' && err.codeName !== 'NamespaceNotFound') {
        console.error(`Could not drop ${collection}.${index}: ${err.message}`);
      }
    }
  }
};

// Accounts already frozen or locked before frozen_at existed: their
// days stop counting from now (only touches ones with no frozen_at yet).
const backfillFrozenClocks = async (db) => {
  try {
    const { modifiedCount } = await db.collection('clients').updateMany(
      { frozen_at: null, $or: [{ status: 'paused' }, { banned: true }] },
      { $set: { frozen_at: new Date() } },
    );
    if (modifiedCount) console.log(`Frozen/locked accounts paused from now: ${modifiedCount}`);
  } catch (err) {
    console.error('Could not backfill frozen accounts:', err.message);
  }
};

// Purchases made before their plan's length was saved with them: filled in
// from the package, so the freeze policy knows it (utils/freezePolicy.js).
const backfillPlanLengths = async (db) => {
  try {
    const plans = await db
      .collection('plans')
      .find({}, { projection: { duration_days: 1 } })
      .toArray();
    let filled = 0;
    for (const { _id, duration_days } of plans) {
      const { modifiedCount } = await db.collection('clients').updateMany(
        { active_plans: { $elemMatch: { plan_ref: _id, duration_days: null } } },
        { $set: { 'active_plans.$[p].duration_days': duration_days } },
        { arrayFilters: [{ 'p.plan_ref': _id, 'p.duration_days': null }] },
      );
      filled += modifiedCount;
    }
    if (filled) console.log(`Plan lengths filled in for ${filled} purchase record(s)`);
  } catch (err) {
    console.error('Could not fill in plan lengths:', err.message);
  }
};

const RETRY_MS = 5000;

// Keeps trying until the database answers. Exiting here instead took the
// whole API down with it — requests in progress were cut off mid-reply, and
// nothing worked until the hosting started the app again. This way it
// recovers by itself, seconds after the database is reachable.
const connectDB = async () => {
  if (!process.env.MONGO_URI) {
    // Can't fix itself, so waiting would only hide it.
    console.error('MONGO_URI is not set');
    process.exit(1);
  }
  let conn;
  while (!conn) {
    try {
      conn = await mongoose.connect(process.env.MONGO_URI);
    } catch (err) {
      console.error(`MongoDB connection error: ${err.message} — trying again in ${RETRY_MS / 1000}s`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
  console.log(`MongoDB connected: ${conn.connection.host}`);
  await dropStaleIndexes(conn.connection.db);
  await backfillFrozenClocks(conn.connection.db);
  await backfillPlanLengths(conn.connection.db);
};

module.exports = connectDB;