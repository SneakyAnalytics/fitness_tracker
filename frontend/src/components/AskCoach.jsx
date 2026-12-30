import React, { useEffect, useRef, useState } from "react";
import { format, parseISO, startOfWeek } from "date-fns";
import { MessageCircle, Send } from "lucide-react";
import { streamSSE } from "../api/client";
import Markdown from "./Markdown";
import VoiceInput from "./VoiceInput";
import { ListenButton, VoicePicker } from "./CoachSpeech";
import { speak, stopSpeaking, unlockSpeech } from "../lib/speech";
import { appendTranscript } from "../lib/recorder";
import { CoachAvatar } from "./CoachLogo";
import { isMuted, peep } from "../lib/sounds";
import "./AskCoach.css";

const SUGGESTIONS = [
  "Fueling plan for this session?",
  "Only have 45 minutes — what should I do instead?",
  "How hard should the main set feel?",
];

// Quick questions to the same coach about one day's workout.
function AskCoach({ date }) {
  const [history, setHistory] = useState([]);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  const abortRef = useRef(null);
  const dictated = useRef(false); // the question being written came from the mic

  useEffect(() => () => stopSpeaking(), []);

  const ask = async (text) => {
    const q = (text ?? question).trim();
    if (!q || busy || recording) return;
    // Asked by voice, answered by voice.
    const readAloud = text === undefined && dictated.current && !isMuted();
    dictated.current = false;
    stopSpeaking();
    if (readAloud) unlockSpeech(); // iPhone needs this during the tap
    setBusy(true);
    setError("");
    setAnswer("");
    setQuestion("");
    abortRef.current = new AbortController();
    let full = "";
    let failed = false;
    try {
      await streamSSE(
        "/coach/ask",
        { date, question: q, history },
        (event) => {
          if (event.type === "text") {
            if (!full) peep();
            full += event.text;
            setAnswer(full);
            setStatus("");
          } else if (event.type === "status") {
            setStatus(event.text);
          } else if (event.type === "error") {
            failed = true;
            setError(event.text);
          } else if (event.type === "done") {
            full = event.answer || full;
          }
        },
        { signal: abortRef.current.signal },
      );
      setHistory((h) => [...h, { role: "user", content: q }, { role: "assistant", content: full }]);
      setAnswer("");
      if (readAloud && !failed && full && !isMuted()) speak(full);
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  return (
    <div className="ask-coach">
      <div className="ask-header">
        <h4>
          <MessageCircle size={18} /> Ask the coach
        </h4>
        <VoicePicker />
      </div>
      <div className="ask-thread">
        {history.map((turn, i) => (
          <div key={i} className={`ask-turn ${turn.role}`}>
            {turn.role === "assistant" && <CoachAvatar size={32} />}
            <div>
              {turn.role === "assistant" ? <><Markdown>{turn.content}</Markdown><ListenButton text={turn.content} /></> : turn.content}
            </div>
          </div>
        ))}
        {busy && (
          <div className="ask-turn assistant">
            <CoachAvatar size={32} speaking />
            <div>{answer ? <Markdown>{answer}</Markdown> : <span className="ask-status">{status ? `🔎 ${status}…` : "Thinking…"}</span>}</div>
          </div>
        )}
        {error && <div className="ask-error">{error}</div>}
      </div>
      {history.length === 0 && !busy && (
        <div className="ask-suggestions">
          {SUGGESTIONS.map((s) => (
            <button key={s} className="btn btn-outline btn-sm" onClick={() => ask(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      <form
        className="ask-input"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <input
          className="input"
          value={question}
          onChange={(e) => {
            setQuestion(e.target.value);
            if (!e.target.value) dictated.current = false;
          }}
          placeholder="Fueling, substitutions, what a movement is…"
          disabled={busy}
        />
        <VoiceInput
          weekStart={format(startOfWeek(parseISO(date), { weekStartsOn: 1 }), "yyyy-MM-dd")}
          disabled={busy}
          onActiveChange={setRecording}
          onText={(text) => {
            dictated.current = true;
            setQuestion((current) => appendTranscript(current, text));
          }}
        />
        <button className="btn btn-primary" type="submit" disabled={busy || recording || !question.trim()}>
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}

export default AskCoach;
