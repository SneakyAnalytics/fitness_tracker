import { describe, expect, it } from "vitest";
import { coachSays, coachScript } from "./coachNotes";

const script = {
  opening: "Today is about hips.",
  movements: [
    { exercise: "Glute Bridge", moment: "intro", text: "Wakes up the glutes." },
    { exercise: "Glute Bridge", moment: "rest", text: "Here's why tempo matters." },
    { exercise: "Pigeon Pose", moment: "hold", text: "Breathe out slowly." },
  ],
};

describe("coach notes in gym mode", () => {
  it("reads the script from a planned or completed session, and ignores ride scripts", () => {
    expect(coachScript({ coach_script: JSON.stringify(script) }).opening).toBe("Today is about hips.");
    expect(coachScript({ plan: { coach_script: JSON.stringify(script) } }).opening).toBe("Today is about hips.");
    expect(coachScript({ coach_script: JSON.stringify({ messages: [] }) })).toBeNull();
    expect(coachScript({})).toBeNull();
  });

  it("explains each movement on the first set and teaches during rest", () => {
    const at = { resting: false, holding: false, setsDone: 0 };
    expect(coachSays(script, "glute bridge", at)).toBe("Wakes up the glutes.");
    expect(coachSays(script, "Glute Bridge", { ...at, resting: true, setsDone: 1 })).toBe("Here's why tempo matters.");
    expect(coachSays(script, "Glute Bridge", { ...at, setsDone: 2 })).toBe("");
    expect(coachSays(script, "Pigeon Pose", { ...at, holding: true })).toBe("Breathe out slowly.");
  });
});
