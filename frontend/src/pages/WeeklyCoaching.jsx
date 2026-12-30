import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { addDays, format, startOfWeek, subWeeks, addWeeks } from "date-fns";
import { ChevronLeft, ChevronRight, RotateCcw, Save, Send, Zap } from "lucide-react";
import { coachAPI, streamSSE } from "../api/client";
import { newTurnId, retryRequest, usageSummary } from "../lib/coachTurns";
import Markdown from "../components/Markdown";
import VoiceInput from "../components/VoiceInput";
import { ListenButton, VoicePicker } from "../components/CoachSpeech";
import { speak, stopSpeaking, unlockSpeech } from "../lib/speech";
import { appendTranscript } from "../lib/recorder";
import WeekReview from "../components/WeekReview";
import { CoachAvatar, CoachBoard, CoachWave } from "../components/CoachLogo";
import { isMuted, peep, whistle } from "../lib/sounds";
import { useWeekParam } from "../hooks/useWeekParam";
import WeekStrip from "../components/WeekStrip";
import { summarizeReview } from "../lib/weekSummary";
import apiClient from "../api/client";
import "../styles/pages.css";
import "./WeeklyCoaching.css";

const MODELS = [
  { id: "CLAUDE_OPUS", label: "Claude Opus 5 (best)" },
  { id: "CLAUDE_SONNET", label: "Claude Sonnet 5" },
  { id: "CLAUDE_HAIKU", label: "Claude Haiku 4.5" },
  { id: "GEMINI_FREE", label: "Gemini Flash" },
];

// The chosen model also writes the workout messages, so keep it across reloads.
const MODEL_KEY = "coach-model";

function savedModel() {
  try {
    const id = localStorage.getItem(MODEL_KEY);
    return MODELS.some((m) => m.id === id) ? id : "CLAUDE_OPUS";
  } catch {
    return "CLAUDE_OPUS";
  }
}

function rememberModel(id) {
  try {
    localStorage.setItem(MODEL_KEY, id);
  } catch {
    /* private mode: the choice just won't persist */
  }
}

function lastCompletedWeek() {
  // On Sunday you recap the week ending today; otherwise last full week.
  const today = new Date();
  const monday = startOfWeek(today, { weekStartsOn: 1 });
  return today.getDay() === 0 ? monday : subWeeks(monday, 1);
}

function currentWeek() {
  return startOfWeek(new Date(), { weekStartsOn: 1 });
}

function PlanPreview({ plan }) {
  if (!plan) return null;
  return (
    <div className="plan-preview card panel-dark">
      <h3>
        Plan for week of {plan.startDate} · {plan.plannedTSS?.min}-{plan.plannedTSS?.max} TSS · FTP {plan.ftp}W
      </h3>
      <div className="plan-days">
        {(plan.days || []).map((day) => (
          <div key={day.dayNumber} className="plan-day">
            <div className="plan-day-date">{day.date}</div>
            {(day.workouts || []).map((w, i) => (
              <div key={i} className="plan-workout">
                <strong>{w.name}</strong>
                <span>
                  {w.type}
                  {w.plannedDuration ? ` · ${w.plannedDuration} min` : ""}
                  {w.plannedTSS?.max ? ` · ${w.plannedTSS.min}-${w.plannedTSS.max} TSS` : ""}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function WeeklyCoaching() {
  const [weekStart, setWeekStart] = useWeekParam(lastCompletedWeek());
  const [urlParams] = useSearchParams();
  const [model, setModel] = useState(savedModel);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [outgoing, setOutgoing] = useState(""); // the message being sent, shown until it's saved
  const [recording, setRecording] = useState(false);
  const [step, setStep] = useState(null); // "review" | "coach"; null = pick automatically
  const bottomRef = useRef(null);
  const dictated = useRef(false); // the message being written came from the mic
  // Once last week's plan is saved there's nothing left to do there: open the current
  // week so its workouts can be matched as they come in. Only on first load.
  const autoPicked = useRef(urlParams.has("week")); // a week in the URL is an explicit choice
  const queryClient = useQueryClient();
  const weekStr = format(weekStart, "yyyy-MM-dd");
  const key = ["coachSession", weekStr, model];

  const { data: session, isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => (await coachAPI.getSession(weekStr, model)).data,
    // A turn can still be running after the page lost its connection.
    refetchInterval: (query) => (query.state.data?.pending_turn?.status === "processing" ? 3000 : false),
  });

  const { data: review } = useQuery({
    queryKey: ["review", weekStr],
    queryFn: async () => (await apiClient.get("/review/week", { params: { week_start: weekStr } })).data,
  });
  const toConfirm = review?.workouts?.filter((w) => w.status === "suggested").length ?? 0;

  // Scroll the chat box itself (not the page) to the newest message.
  useEffect(() => {
    const box = bottomRef.current?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  }, [session?.messages?.length, streaming]);

  useEffect(() => setStep(null), [weekStr]);
  useEffect(() => () => stopSpeaking(), [weekStr]); // on leaving the page or changing week

  useEffect(() => {
    if (autoPicked.current || !session) return;
    autoPicked.current = true;
    if (session.phase === "SAVED" && weekStart < currentWeek()) setWeekStart(currentWeek());
  }, [session, weekStart]);

  const goToWeek = (w) => {
    autoPicked.current = true;
    setWeekStart(w);
  };

  const run = async (path, extra = {}, turnId = newTurnId(), readAloud = false) => {
    const typed = extra.message || extra.feedback || "";
    let failed = "";
    stopSpeaking();
    setBusy(true);
    setError("");
    setNotice("");
    setStreaming("");
    setOutgoing(typed);
    let text = "";
    try {
      await streamSSE(path, { week_start: weekStr, model, turn_id: turnId, ...extra }, (event) => {
        if (event.type === "text") {
          if (!text) peep(); // the coach starts talking
          text += event.text;
          setStreaming(text);
          setStatus("");
        } else if (event.type === "status") {
          setStatus(event.text);
        }
        // "error" events show on the unfinished turn below, with a Retry button.
      });
    } catch (err) {
      failed = err.name === "TypeError" ? "Connection lost." : err.message;
    } finally {
      await queryClient.invalidateQueries({ queryKey: key });
      const saved = queryClient.getQueryData(key);
      const received = saved?.pending_turn?.id === turnId
        || saved?.messages?.some((m) => m.role === "user" && m.content === typed);
      if (failed && !(received && saved?.pending_turn?.status === "processing")) setError(failed);
      if (failed && typed && !received) setInput(typed); // never lose what was typed
      // Read the saved reply, not the stream, and only when this turn finished.
      const reply = saved?.messages?.[saved.messages.length - 1];
      if (readAloud && !failed && !isMuted() && saved?.pending_turn?.id !== turnId && reply?.role === "assistant") {
        speak(reply.content);
      }
      setBusy(false);
      setStatus("");
      setStreaming("");
      setOutgoing("");
    }
  };

  const send = (e) => {
    e.preventDefault();
    const message = input.trim();
    if (!message || busy || recording || pending?.status === "processing") return;
    setInput("");
    // Asked by voice, answered by voice.
    const readAloud = dictated.current && !isMuted();
    dictated.current = false;
    if (readAloud) unlockSpeech(); // iPhone needs this during the tap
    if (session?.phase === "REVIEWING" && session?.current_plan) {
      run("/coach/session/edit", { feedback: message }, newTurnId(), readAloud);
    } else {
      run("/coach/session/message", { message }, newTurnId(), readAloud);
    }
  };

  const save = async () => {
    setSaving(true);
    setBusy(true);
    setError("");
    try {
      // The save runs on the server (Zwift files take a few minutes); poll until it's done.
      let job = (await coachAPI.savePlan(weekStr, model)).data;
      const started = Date.now();
      while (job.state === "running") {
        const mins = Math.floor((Date.now() - started) / 60000);
        setStatus(`Saving the plan, writing your coach's messages and building Zwift files${mins ? ` (${mins} min so far)` : ""}`);
        await new Promise((r) => setTimeout(r, 3000));
        job = (await coachAPI.saveStatus(weekStr)).data;
      }
      if (job.state === "error") throw new Error(job.message || "Saving failed");
      whistle(); // plan saved
      setNotice(`${job.message} · ${job.zwift_files?.length || 0} Zwift files`);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(err.response?.data?.detail || err.message);
    } finally {
      setStatus("");
      setSaving(false);
      setBusy(false);
    }
  };

  const messages = session?.messages || [];
  const phase = session?.phase || "ANALYSIS";
  const pending = busy ? null : session?.pending_turn;
  const working = busy || pending?.status === "processing";
  const usage = usageSummary(session?.usage, weekStr);
  const latestRecap = lastCompletedWeek();
  const weekFinished = weekStart <= latestRecap;
  const thisWeek = currentWeek();
  const range = `${format(weekStart, "MMM d")}–${format(addDays(weekStart, 6), "MMM d")}`;
  // Start on the review step until the conversation has begun.
  const activeStep = step || (messages.length === 0 && !session?.pending_turn ? "review" : "coach");

  return (
    <div className="page-container coaching-page">
      <div className="page-header coaching-header">
        <div className="hero-title">
          <CoachBoard size={116} />
          <div>
            <h1 className="page-title">Weekly Coaching</h1>
            <p className="header-subtitle">
              {weekFinished
                ? <>Recap of {range}{phase === "SAVED" ? " · plan saved" : ""}</>
                : <>This week, {range} · match workouts as you go; the coach opens Sunday</>}
            </p>
            {usage && (
              <p className="coach-cost" title={usage.title}>
                <span>{usage.week}</span>
                <span>{usage.month}</span>
              </p>
            )}
          </div>
        </div>
        <div className="coaching-controls">
          <button className="btn btn-outline icon-btn" title="Previous week" onClick={() => goToWeek(subWeeks(weekStart, 1))}>
            <ChevronLeft size={18} />
          </button>
          <button className="btn btn-outline icon-btn" title="Next week" disabled={weekStart >= thisWeek}
                  onClick={() => goToWeek(addWeeks(weekStart, 1))}>
            <ChevronRight size={18} />
          </button>
          <select className="input" value={model} disabled={busy}
                  onChange={(e) => { setModel(e.target.value); rememberModel(e.target.value); }}>
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <VoicePicker />
        </div>
      </div>

      {review?.workouts && (() => {
        const r = summarizeReview(review.workouts);
        return (
          <WeekStrip label={weekFinished ? "That week" : "This week"} items={[
            { label: "Sessions", value: r.total, sub: `${r.hours} h · ${r.tss} TSS` },
            { label: "Confirmed", value: r.confirmed, tone: "good" },
            { label: "To confirm", value: r.toConfirm, tone: r.toConfirm ? "warn" : "", sub: r.toConfirm ? "check them in step 1" : "nothing waiting" },
            phase === "SAVED" && { label: "Next week's plan", value: "Saved", tone: "good" },
          ]} />
        );
      })()}

      <div className="coaching-steps" role="tablist">
        <button role="tab" aria-selected={activeStep === "review"}
                className={`step-tab ${activeStep === "review" ? "active" : ""}`} onClick={() => setStep("review")}>
          ① Review week{toConfirm > 0 && <span className="step-badge">{toConfirm} to confirm</span>}
        </button>
        <button role="tab" aria-selected={activeStep === "coach"}
                className={`step-tab ${activeStep === "coach" ? "active" : ""}`} onClick={() => setStep("coach")}>
          ② Coach &amp; plan
        </button>
      </div>

      {activeStep === "review" && <WeekReview weekStart={weekStr} onDone={() => setStep("coach")} />}

      {activeStep === "coach" && (
      <>
      {toConfirm > 0 && messages.length === 0 && (
        <div className="notice">
          {toConfirm} workout(s) aren't confirmed yet — the coach works best when the week is reviewed first.
        </div>
      )}
      <div className="chat card">
        {isLoading && <div className="spinner">Loading session…</div>}
        {!isLoading && messages.length === 0 && !working && !pending && (
          <div className="chat-empty">
            <CoachWave size={130} />
            {weekFinished ? (
              <>
                <p>Your coach will review the week, check your training load and history, and ask a couple of questions.</p>
                <button className="btn btn-primary" onClick={() => run("/coach/session/begin")}>
                  Begin coaching session
                </button>
              </>
            ) : (
              <p>
                This week isn't over yet. The coaching session opens on Sunday {format(addDays(weekStart, 6), "MMM d")};
                until then, match workouts in <button className="link-btn" onClick={() => setStep("review")}>① Review week</button>.
              </p>
            )}
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "assistant" ? (
            <div key={i} className="chat-row">
              <CoachAvatar />
              <div className="chat-msg assistant">
                <Markdown>{m.content}</Markdown>
                <ListenButton text={m.content} />
              </div>
            </div>
          ) : (
            <div key={i} className={`chat-msg ${m.role}`}>
              {m.content}
            </div>
          )
        )}
        {(outgoing || pending?.input) && <div className="chat-msg user">{outgoing || pending.input}</div>}
        {pending?.status === "failed" && (
          <div className="chat-failed" role="alert">
            <span>That didn't go through. {pending.error}</span>
            <button className="btn btn-outline" onClick={() => run(...retryRequest(pending), pending.id)}>
              <RotateCcw size={14} /> Retry
            </button>
          </div>
        )}
        {working && (
          <div className="chat-row">
            <CoachAvatar speaking />
            <div className="chat-msg assistant">
              {saving && <div className="spinner saving-runner" aria-hidden="true" />}
              {status && <div className="chat-status">{saving ? "" : "🔎 "}{status}…</div>}
              {streaming ? <Markdown>{streaming}</Markdown> : !status && (
                <span className="chat-status">{busy ? "Thinking…" : "Still working on it. The reply will appear here."}</span>
              )}
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {phase === "SAVED" && !busy && (
        <div className="notice">
          This week's coaching is done: the plan for the week of {format(addWeeks(weekStart, 1), "MMM d")} was saved.
          {weekStart < thisWeek && (
            <> <button className="link-btn" onClick={() => goToWeek(addWeeks(weekStart, 1))}>
              Go to the week of {format(addWeeks(weekStart, 1), "MMM d")} →
            </button></>
          )}
        </div>
      )}
      {error && <div className="error-message">{error}</div>}
      {notice && <div className="notice">{notice}</div>}

      {messages.length > 0 && phase !== "SAVED" && (
        <form className="chat-input" onSubmit={send}>
          <textarea
            className="input"
            rows={2}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (!e.target.value) dictated.current = false;
            }}
            placeholder={phase === "REVIEWING" ? "Ask for changes to specific days…" : "Reply to your coach…"}
            disabled={working}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) send(e);
            }}
          />
          <VoiceInput
            weekStart={weekStr}
            disabled={working}
            onActiveChange={setRecording}
            onText={(text) => {
              dictated.current = true;
              setInput((current) => appendTranscript(current, text));
              queryClient.invalidateQueries({ queryKey: key }); // show the updated cost
            }}
          />
          <button className="btn btn-primary" type="submit" disabled={working || recording || !input.trim()}>
            <Send size={16} />
          </button>
        </form>
      )}

      <div className="coaching-actions">
        {messages.length > 0 && !session?.current_plan && (
          <button className="btn btn-secondary" disabled={working} onClick={() => run("/coach/session/generate")}>
            <Zap size={16} /> Generate my plan now
          </button>
        )}
        {session?.current_plan && phase !== "SAVED" && (
          <button className="btn btn-primary" disabled={working} onClick={save}>
            <Save size={16} /> Save plan &amp; generate Zwift files
          </button>
        )}
      </div>

      <PlanPreview plan={session?.current_plan} />
      </>
      )}
    </div>
  );
}

export default WeeklyCoaching;
