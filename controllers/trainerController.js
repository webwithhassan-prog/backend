const Trainer = require("../models/Trainer");
const TimeSlot = require("../models/TimeSlot");
const { runRegeneration, saveMissingClassTypes } = require("./timetableController");
const { isRecordingName, trainerDisplayName } = require("../utils/classType");

// @desc Get all trainers — names as saved, plus how clients see them
const getTrainers = async (req, res) => {
  try {
    const trainers = await Trainer.find();
    res.json(
      trainers.map((t) => ({
        ...t.toObject(),
        display_name: trainerDisplayName(t.name),
        // The made-up "Recorded Class" trainer from before time slots
        // could be marked as recorded.
        is_recording: isRecordingName(t.name),
      })),
    );
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// @desc Create a trainer
const createTrainer = async (req, res) => {
  try {
    const trainer = await Trainer.create(req.body);
    res.status(201).json(trainer);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// @desc Update a trainer
const updateTrainer = async (req, res) => {
  try {
    const trainer = await Trainer.findByIdAndUpdate(req.params.id, req.body, {
      returnDocument: "after",
      runValidators: true,
    });
    if (!trainer) return res.status(404).json({ message: "Trainer not found" });
    res.json(trainer);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// @desc Delete a trainer
const deleteTrainer = async (req, res) => {
  try {
    // Recorded slots keep their type once their trainer is gone; a live
    // class without a trainer makes no sense.
    await saveMissingClassTypes();
    const liveSlots = await TimeSlot.countDocuments({
      trainer_ref: req.params.id,
      class_type: "live",
    });
    if (liveSlots > 0) {
      return res.status(400).json({
        message: `This trainer has ${liveSlots} live time slot${liveSlots === 1 ? "" : "s"} — give ${liveSlots === 1 ? "it" : "them"} to another trainer in Timetable first.`,
      });
    }
    const trainer = await Trainer.findByIdAndDelete(req.params.id);
    if (!trainer) return res.status(404).json({ message: "Trainer not found" });
    await TimeSlot.updateMany({ trainer_ref: req.params.id }, { $set: { trainer_ref: null } });
    await runRegeneration().catch((err) =>
      console.error("Regeneration after trainer removal failed:", err.message),
    );
    res.json({ message: "Trainer removed" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
// @desc Get trainers (public — limited fields only)
const getPublicTrainers = async (req, res) => {
  try {
    const trainers = await Trainer.find().select("name specialty");
    res.json(
      trainers
        .filter((t) => !isRecordingName(t.name))
        .map((t) => ({ ...t.toObject(), name: trainerDisplayName(t.name) })),
    );
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

module.exports = {
  getTrainers,
  createTrainer,
  updateTrainer,
  deleteTrainer,
  getPublicTrainers,
};
