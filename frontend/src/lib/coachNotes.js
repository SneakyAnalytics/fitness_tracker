// The coach's messages saved with a planned session (strength, mobility, runs).
import { parseJSONField } from "./workouts";

export function coachScript(workout) {
  const script = parseJSONField(workout?.plan?.coach_script ?? workout?.coach_script, null);
  return script && typeof script === "object" && !Array.isArray(script.messages) ? script : null;
}

const same = (a, b) => (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase();

export function movementNotes(script, exerciseName) {
  return (script?.movements || []).filter((m) => same(m.exercise, exerciseName) && m.text);
}

/** What the coach says right now in gym mode, or "" if nothing. */
export function coachSays(script, exerciseName, { resting, holding, setsDone }) {
  const notes = movementNotes(script, exerciseName);
  const at = (...moments) => notes.filter((n) => moments.includes(n.moment)).map((n) => n.text).join(" ");
  if (resting) return at("rest", "hold");
  if (setsDone === 0) return at("intro") || (holding ? at("hold") : "");
  return holding ? at("hold") : "";
}
