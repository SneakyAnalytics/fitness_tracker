import React from "react";
import { CoachAvatar } from "./CoachLogo";
import "./CoachSays.css";

/** The coach speaking during a session: kept apart from the form cues. */
function CoachSays({ text, size = 34 }) {
  if (!text) return null;
  return (
    <aside className="coach-says" aria-label="From your coach" aria-live="polite">
      <CoachAvatar size={size} />
      <p>{text}</p>
    </aside>
  );
}

export default CoachSays;
