// Live and recorded classes, and how trainer names are shown to clients.
//
// Before slots had a class_type the admin told the two apart with trainer
// names: "Live--Nukhba Trainer" for live classes and a made-up trainer
// called "Recorded Class". Those names still work: they decide the type of
// a slot that has none saved, and are cleaned up before anyone sees them.

const isRecordingName = (name) => /\brecord(ed|ing|ings)?\b/i.test(name || "");

// `doc` is a TimeSlot or Class with trainer_ref populated.
const classTypeOf = (doc) =>
  doc.class_type || (isRecordingName(doc.trainer_ref?.name) ? "recorded" : "live");

const TITLE = /^(miss|mrs|ms|mr|dr|madam|ma'am|coach)\b\.?\s*/i;

// "Live--Nukhba Trainer" -> "Miss Nukhba". A title already there is kept.
const trainerDisplayName = (name) => {
  const clean = String(name || "")
    .replace(/^\s*live\b[\s\-–—:|/]*/i, "")
    .replace(/[\s\-–—:|/]*\btrainer\s*$/i, "")
    .trim();
  if (!clean) return "Fitness Zone Trainer";
  return TITLE.test(clean) ? clean : `Miss ${clean}`;
};

// A slot or class as clients and the admin's timetable see it: its type,
// and the trainer's clean name (none for the made-up "Recorded Class").
const withClassType = (doc) => {
  const out = doc.toObject ? doc.toObject() : { ...doc };
  out.class_type = classTypeOf(out);
  if (out.trainer_ref?.name) {
    out.trainer_ref = isRecordingName(out.trainer_ref.name)
      ? null
      : { ...out.trainer_ref, name: trainerDisplayName(out.trainer_ref.name) };
  }
  return out;
};

module.exports = { isRecordingName, classTypeOf, trainerDisplayName, withClassType };
