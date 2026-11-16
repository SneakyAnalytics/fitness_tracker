import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { beep, ding, audio } from "../lib/sounds";
import { clock } from "../lib/gym";
import "./HoldTimer.css";

const SWITCH_SECONDS = 5;

/**
 * State for a stretch or hold: runs each side and set in turn, beeps the last three seconds, dings at the end of each
 * hold and gives a short "switch" gap before starting the next by itself. `steps` is empty for exercises that aren't
 * timed. `resetKey` restarts it for a new exercise; `onStep(n)` reports holds finished.
 *
 * The primary button (Start / Pause / Resume / Start now) is returned as `primary` so the screen can put it in the
 * fixed bottom bar next to Next; the readout is a separate component.
 */
export function useHoldTimer(steps, resetKey, onStep) {
  const [step, setStep] = useState(0);            // hold in progress; steps.length once everything is done
  const [phase, setPhase] = useState("idle");     // idle | run | pause | switch | done
  const [endsAt, setEndsAt] = useState(0);
  const [frozen, setFrozen] = useState(0);        // seconds left when paused
  const [now, setNow] = useState(Date.now());
  const lastBeep = useRef(null);
  const active = steps.length > 0;
  const current = steps[Math.min(step, steps.length - 1)];
  const left = phase === "pause" ? frozen : Math.max(0, Math.ceil((endsAt - now) / 1000));

  useEffect(() => { setStep(0); setPhase("idle"); }, [resetKey]);

  useEffect(() => {
    if (phase !== "run" && phase !== "switch") return undefined;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [phase]);

  const begin = (seconds, nextPhase) => { setNow(Date.now()); setEndsAt(Date.now() + seconds * 1000); setPhase(nextPhase); };

  useEffect(() => {
    if (!active || (phase !== "run" && phase !== "switch")) return;
    if (left > 0 && left <= 3 && lastBeep.current !== `${phase}${left}`) { lastBeep.current = `${phase}${left}`; beep(880, 90); }
    if (left > 0) return;
    lastBeep.current = null;
    ding();
    navigator.vibrate?.([200, 100, 200]);
    if (phase === "switch") { begin(current.seconds, "run"); return; }
    const finished = step + 1;
    onStep(finished);
    setStep(finished);
    if (finished >= steps.length) setPhase("done"); else begin(SWITCH_SECONDS, "switch");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, left]);

  if (!active) return { active: false };

  const start = () => { audio(); begin(current.seconds, "run"); };
  const pause = () => { setFrozen(left); setPhase("pause"); };
  const resume = () => begin(frozen, "run");
  const skip = () => { setEndsAt(Date.now()); setNow(Date.now() + 1); };      // finish this hold (or the switch gap) now
  const more = () => { setEndsAt((t) => t + 15000); if (phase === "pause") setFrozen((f) => f + 15); };

  const primary = {
    idle: { label: "Start", icon: Play, run: start },
    run: { label: "Pause", icon: Pause, run: pause },
    pause: { label: "Resume", icon: Play, run: resume },
    switch: { label: "Start now", icon: Play, run: skip },
    done: null,
  }[phase];

  return { active: true, phase, step, left, current, next: steps[step + 1], total: steps.length, primary, more, skip,
           running: phase === "run" || phase === "pause" };
}

/** Compact readout: what is being held, the countdown, and the two small controls. */
export function HoldReadout({ timer, steps }) {
  if (!timer.active) return null;
  if (timer.phase === "done") return <div className="hold hold-done">All holds done</div>;
  const { current, phase, next } = timer;
  const side = (s) => (s?.side ? `${s.side} side` : "next set");
  const label = phase === "switch" ? `Next: ${side(current)}` : current.side ? `${current.side} side` : "Hold";
  const setText = phase !== "switch" && steps.some((s) => s.set > 0) ? ` · set ${current.set + 1}` : "";
  return (
    <div className={`hold ${phase}`} aria-live="polite">
      <div className="hold-text">
        <span className="hold-label">{label}{setText}</span>
        <span className="hold-count">{timer.step + 1} of {timer.total}{next && phase !== "switch" ? ` · then ${side(next)}` : ""}</span>
      </div>
      <span className="hold-time">{phase === "idle" ? clock(current.seconds) : clock(timer.left)}</span>
      {timer.running && (
        <div className="hold-actions">
          <button onClick={timer.more}>+15 s</button>
          <button onClick={timer.skip}>Done</button>
        </div>
      )}
    </div>
  );
}
