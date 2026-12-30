import React, { useEffect, useRef, useState } from "react";
import { Check, Mic, RotateCcw, X } from "lucide-react";
import { coachAPI } from "../api/client";
import { MAX_SECONDS, pickMimeType, recordingForm, recordingProblem } from "../lib/recorder";
import { clock } from "../lib/gym";
import { stopSpeaking } from "../lib/speech";
import "./VoiceInput.css";

/**
 * Mic button: records, turns the recording into text and hands it to onText.
 * It never sends anything to the coach. Place it inside a wrapping flex row;
 * the recording bar takes a line of its own.
 */
function VoiceInput({ weekStart, onText, onActiveChange, disabled }) {
  const [state, setState] = useState("idle"); // idle | recording | transcribing
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState("");
  const [unsent, setUnsent] = useState(null); // a recording whose transcription failed
  const rec = useRef(null); // { recorder, stream, audio, timers, discard }
  const bar = useRef(null);
  const mounted = useRef(true);

  useEffect(() => {
    onActiveChange?.(state !== "idle");
    // The bar can open behind the phone's bottom tab bar; bring it into view.
    if (state === "recording") bar.current?.scrollIntoView({ block: "nearest" });
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  const release = () => {
    const r = rec.current;
    if (!r) return;
    r.timers.forEach(clearInterval);
    r.stream.getTracks().forEach((t) => t.stop()); // turns the mic indicator off
    r.audio?.close().catch(() => {});
    rec.current = null;
  };

  const finish = (discard = false) => {
    const r = rec.current;
    if (!r || r.recorder.state === "inactive") return;
    r.discard = discard;
    r.recorder.stop();
  };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; finish(true); release(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const transcribe = async (blob) => {
    setState("transcribing");
    setError("");
    try {
      const { data } = await coachAPI.transcribe(recordingForm(weekStart, blob));
      setUnsent(null);
      if (data.transcript) onText(data.transcript);
      else setError("I didn't catch any words. Try again.");
    } catch (err) {
      setUnsent(blob);
      setError(err.response?.data?.detail || "Couldn't reach the server.");
    } finally {
      setState("idle");
    }
  };

  const start = async () => {
    stopSpeaking(); // the mic shouldn't hear the coach
    setError("");
    setUnsent(null);
    const problem = recordingProblem();
    if (problem) return setError(problem);
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      return setError(err.name === "NotAllowedError"
        ? "Microphone access is blocked. Allow it in your browser settings."
        : "Couldn't open the microphone.");
    }
    if (!mounted.current) return stream.getTracks().forEach((t) => t.stop());

    const mimeType = pickMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      const discard = rec.current?.discard;
      release();
      if (discard || !mounted.current) return setState("idle");
      transcribe(new Blob(chunks, { type: recorder.mimeType || mimeType }));
    };

    // A simple level meter, so it's obvious the mic is hearing you.
    const audio = window.AudioContext ? new AudioContext() : null;
    const analyser = audio?.createAnalyser();
    if (analyser) audio.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser?.fftSize || 0);
    const meter = setInterval(() => {
      if (!analyser) return;
      analyser.getByteTimeDomainData(samples);
      setLevel(Math.min(1, Math.max(...samples.map((s) => Math.abs(s - 128))) / 64));
    }, 100);

    const startedAt = Date.now();
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setSeconds(elapsed);
      if (elapsed >= MAX_SECONDS) finish();
    }, 250);

    rec.current = { recorder, stream, audio, timers: [meter, timer], discard: false };
    setSeconds(0);
    setState("recording");
    recorder.start();
  };

  return (
    <>
      <button type="button" className="btn btn-outline voice-mic" onClick={start} aria-label="Record a message"
              title="Record a message" disabled={disabled || state !== "idle"}>
        <Mic size={16} />
      </button>
      {state === "recording" && (
        <div className="voice-bar" ref={bar}>
          <span className="voice-dot" aria-hidden="true" />
          <span className="voice-time">{clock(seconds)}</span>
          <span className="voice-level" aria-hidden="true">
            {[0.5, 0.8, 1, 0.8, 0.5].map((h, i) => <i key={i} style={{ height: `${4 + level * h * 18}px` }} />)}
          </span>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => finish(true)}><X size={14} /> Cancel</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => finish()}><Check size={14} /> Done</button>
        </div>
      )}
      {state === "transcribing" && <div className="voice-bar" role="status">Writing that down…</div>}
      {state === "idle" && error && (
        <div className="voice-bar voice-error" role="alert">
          <span>{error}</span>
          {unsent && (
            <button type="button" className="btn btn-outline" onClick={() => transcribe(unsent)}>
              <RotateCcw size={14} /> Try again
            </button>
          )}
        </div>
      )}
    </>
  );
}

export default VoiceInput;
