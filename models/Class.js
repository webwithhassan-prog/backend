const mongoose = require('mongoose');

const classSchema = new mongoose.Schema(
  {
    // Empty for a recorded class without a trainer.
    trainer_ref: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Trainer',
      default: null,
    },
    // Copied from the time slot; see utils/classType.js for older classes.
    class_type: {
      type: String,
      enum: ['live', 'recorded'],
    },
    type: {
      type: String,
      required: true,
      trim: true,
    },
    datetime: {
      type: Date,
      required: true,
    },
    // No cap by default — Zoom sessions here aren't attendance-limited.
    // Left as an optional override in case a specific session ever needs one.
    capacity: {
      type: Number,
      default: null,
    },
    status: {
      type: String,
      enum: ['scheduled', 'cancelled'],
      default: 'scheduled',
    },
    cancel_reason: {
      type: String,
      trim: true,
    },
    zoom_meeting_id: {
      type: String,
    },
    zoom_join_url: {
      type: String,
    },
    // When the "starting soon" notifications went out (once per class).
    starting_soon_sent_at: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// Date-range reads (public schedule, reminders, cleanup) and the per-slot
// lookups the daily schedule regeneration runs for every trainer and day.
classSchema.index({ datetime: 1 });
classSchema.index({ trainer_ref: 1, datetime: 1 });

module.exports = mongoose.model('Class', classSchema);