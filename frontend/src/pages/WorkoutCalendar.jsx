import React, { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Target,
  TrendingUp,
  X,
  Printer,
  Play,
  Bike,
  Footprints,
  Dumbbell,
  Activity,
  TreePine,
  CheckCircle2,
} from "lucide-react";
import { format, parseISO, startOfWeek, addDays, addWeeks, subWeeks, isSameDay } from "date-fns";
import { workoutAPI } from "../api/client";
import { useWeek, useWeather } from "../hooks/useWeekData";
import WeatherChip from "../components/WeatherChip";
import WeekStrip from "../components/WeekStrip";
import { summarizeWeek } from "../lib/weekSummary";
import { workVsPlan } from "../lib/progression";
import { CoachBadge, CoachCalendar, SessionArt, sessionArtKey } from "../components/CoachLogo";
import { useWeekParam } from "../hooks/useWeekParam";
import { useAthleteSettings } from "../hooks/useAthleteSettings";
import {
  flattenExercises,
  isCardioType,
  isRoutineType,
  displayName,
  mergeDayWorkouts,
  minutes,
  tssLabel,
  parseJSONField,
  resolvePowerTarget,
} from "../lib/workouts";
import IntervalVisualizer from "../components/IntervalVisualizer";
import ExerciseDetail from "../components/ExerciseDetail";
import GymMode from "../components/GymMode";
import AskCoach from "../components/AskCoach";
import CoachSays from "../components/CoachSays";
import { coachScript, movementNotes } from "../lib/coachNotes";
import "./WorkoutCalendar.css";

function getWorkoutIcon(type) {
  const t = type?.toLowerCase() || "";
  if (t.includes("bike") || t.includes("cycling")) return { Icon: Bike, color: "var(--color-cycling)" };
  if (t.includes("run")) return { Icon: Footprints, color: "var(--color-running)" };
  if (t.includes("strength") || t.includes("routine")) return { Icon: Dumbbell, color: "var(--color-strength)" };
  if (t.includes("yoga") || t.includes("mobility")) return { Icon: Activity, color: "var(--color-strength)" };
  if (t.includes("ski")) return { Icon: TreePine, color: "var(--color-other)" };
  return { Icon: Clock, color: "var(--color-other)" };
}

function cardState(w, date) {
  if (w.completed) return w.plan ? "completed" : "unplanned";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return date < today ? "missed" : "planned";
}


function WorkoutCalendar() {
  const [weekStart, setWeekStart] = useWeekParam(startOfWeek(new Date(), { weekStartsOn: 1 }));
  const [selectedKey, setSelectedKey] = useState(null);
  const { data, isLoading, error } = useWeek(weekStart);
  const { data: weather = {} } = useWeather(weekStart);
  const { ftp } = useAthleteSettings();

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const byDay = useMemo(() => {
    const out = {};
    weekDays.forEach((d) => {
      const key = format(d, "yyyy-MM-dd");
      out[key] = data ? mergeDayWorkouts(data.proposed, data.completed, key) : [];
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, weekStart]);
  const today = format(new Date(), "yyyy-MM-dd");
  const week = data ? summarizeWeek({ proposed: data.proposed, completed: data.completed, plan: data.plan, weather, today }) : null;
  const dayName = (d) => format(parseISO(d), "EEE");
  const stripItems = week && [
    week.band && { label: "Load", value: `${week.tss} TSS`, bar: { value: week.tss, min: week.band.min, max: week.band.max }, sub: `plan ${week.band.min}-${week.band.max}` },
    week.planned > 0 && { label: "Planned sessions done", value: `${week.matched} of ${week.planned}`, tone: week.missed ? "warn" : "good",
                          sub: week.missed ? `${week.missed} missed` : week.upcoming ? `${week.upcoming} still to come` : "all done" },
    { label: "Unplanned", value: week.unplanned, sub: "commutes, saunas, extras" },
    week.wetDays.length > 0 && { label: "Rain ahead", value: week.wetDays.map(dayName).join(", "), tone: "wet", sub: "50%+ chance" },
  ];
  const selected = Object.values(byDay).flat().find((w) => w.key === selectedKey) || null;

  const selectWorkout = (w) => {
    setSelectedKey(w.key === selectedKey ? null : w.key);
  };

  // A link from the Today page (?open=plan-12) opens that session once the week has loaded.
  const [params, setParams] = useSearchParams();
  const openKey = params.get("open");
  useEffect(() => {
    if (!openKey || !data) return;
    if (Object.values(byDay).flat().some((w) => w.key === openKey)) setSelectedKey(openKey);
    setParams((p) => {
      const q = new URLSearchParams(p);
      q.delete("open");
      return q;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey, data]);

  // Opening a session brings its detail into view instead of leaving it below the fold.
  const detailRef = useRef(null);
  useEffect(() => {
    if (!selectedKey || !detailRef.current) return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    detailRef.current.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  }, [selectedKey]);

  return (
    <div className="workout-calendar-container">
      <div className="calendar-header">
        <div className="header-title">
          <CoachCalendar size={116} />
          <div>
            <h1>Workout Calendar</h1>
            <p className="header-subtitle">
              Week of {format(weekStart, "MMM d")} - {format(addDays(weekStart, 6), "MMM d, yyyy")}
              {data?.plan?.plannedTSS_min ? ` · plan ${data.plan.plannedTSS_min}-${data.plan.plannedTSS_max} TSS` : ""}
            </p>
          </div>
        </div>
        <div className="header-actions">
          <button
            className="btn btn-outline"
            onClick={() => setWeekStart(startOfWeek(new Date(), { weekStartsOn: 1 }))}
          >
            Today
          </button>
          <Link className="btn btn-outline" to={`/print?week=${format(weekStart, "yyyy-MM-dd")}`} title="A clean page of this week's plan to print, save as a PDF or send" aria-label="Print or share this week's plan">
            <Printer size={16} /> <span className="btn-label">Print / share</span>
          </Link>
          <div className="week-nav">
            <button className="btn btn-outline icon-btn" onClick={() => setWeekStart((w) => subWeeks(w, 1))}>
              <ChevronLeft size={20} />
            </button>
            <button className="btn btn-outline icon-btn" onClick={() => setWeekStart((w) => addWeeks(w, 1))}>
              <ChevronRight size={20} />
            </button>
          </div>
        </div>
      </div>

      {stripItems && <WeekStrip items={stripItems} label={weekStart.getTime() === startOfWeek(new Date(), { weekStartsOn: 1 }).getTime() ? "This week" : "That week"} />}

      {error && <div className="error-message">Could not load this week: {error.message}</div>}

      <div className="calendar-grid-compact">
        {isLoading ? (
          <div className="spinner">Loading workouts...</div>
        ) : (
          weekDays.map((date) => {
            const dayWorkouts = byDay[format(date, "yyyy-MM-dd")] || [];
            return (
              <div key={date.toISOString()} className={`calendar-day-compact ${isSameDay(date, new Date()) ? "today" : ""}`}>
                <div className="day-header-compact">
                  <span className="day-name">{format(date, "EEE")}</span>
                  <span className="day-number">{format(date, "d")}</span>
                </div>
                <WeatherChip day={weather[format(date, "yyyy-MM-dd")]} />
                <div className="day-workouts-compact">
                  {dayWorkouts.length === 0 ? (
                    <div className="no-workout-indicator"><SessionArt type="rest" name="rest day" size={44} /><span>Rest Day</span></div>
                  ) : (
                    dayWorkouts.map((w) => {
                      const { Icon, color } = getWorkoutIcon(w.type);
                      const tss = tssLabel(w);
                      const state = cardState(w, date);
                      return (
                        <div
                          key={w.key}
                          className={`workout-mini-card ${state} ${w.key === selectedKey ? "expanded" : ""}`}
                          onClick={() => selectWorkout(w)}
                          title={displayName(w)}
                        >
                          <div className="workout-mini-head">
                            <span className="workout-mini-icon" style={{ color }}>
                              {sessionArtKey(w.type, displayName(w)) ? (
                                <SessionArt type={w.type} name={displayName(w)} size={28} />
                              ) : (
                                <Icon size={15} />
                              )}
                              {state === "completed" && (
                                <CheckCircle2 className="mini-check" size={14} color="var(--color-success, #2e7d32)" />
                              )}
                            </span>
                            <div className="workout-mini-info">
                              <div className="workout-mini-title">{displayName(w)}</div>
                            </div>
                          </div>
                          <div className="workout-mini-stats">
                            <span>{minutes(w)} min</span>
                            {tss && <span>{tss}</span>}
                            {w.execution_score != null && <span>exec {w.execution_score}/10</span>}
                          </div>
                          {state === "unplanned" && <span className="workout-mini-tag">unplanned</span>}
                          {state === "missed" && <span className="workout-mini-tag">not done</span>}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {selected && (
        <div className="workout-detail-expandable" ref={detailRef}>
          <div className="workout-detail-header">
            {sessionArtKey(selected.type, displayName(selected)) ? (
              <SessionArt type={selected.type} name={displayName(selected)} size={132} className="detail-art" />
            ) : (
              <CoachBadge size={132} className="detail-art" />
            )}
            <div className="workout-detail-title-section">
              <h2>{displayName(selected)}</h2>
              <div className="workout-detail-meta">
                <span>{selected.type}</span>
                <span className="dot">•</span>
                <span>{minutes(selected)} minutes</span>
                {tssLabel(selected) && (
                  <>
                    <span className="dot">•</span>
                    <span>{tssLabel(selected)}</span>
                  </>
                )}
              </div>
            </div>
            <div className="workout-detail-actions">
              {selected.completed && selected.fit_file_id && (
                <Link className="btn btn-outline" to={`/compare?a=${selected.id}`}>Compare ride</Link>
              )}
              <button className="btn btn-outline icon-btn" onClick={() => setSelectedKey(null)}>
                <X size={20} />
              </button>
            </div>
          </div>

          <div className="workout-detail-content">
            <WorkoutDetailView workout={selected} ftp={ftp} />
          </div>
        </div>
      )}
    </div>
  );
}

function ExerciseList({ workout }) {
  const exercises = flattenExercises(workout);
  const coach = coachScript(workout);
  const [gym, setGym] = useState(false);
  const planId = workout.plan?.id ?? (workout.completed ? null : workout.id);
  const date = workout.date;
  const queryClient = useQueryClient();
  const perfKey = ["performance", planId, date];
  const { data: saved } = useQuery({
    queryKey: perfKey,
    enabled: Boolean(planId),
    queryFn: async () => (await workoutAPI.getPerformance(planId, date)).data?.performance_data || {},
  });

  if (exercises.length === 0) return <div className="no-exercises">No exercise details available</div>;

  // The backend stores one record per workout, so always send every exercise's log.
  const save = async (exerciseId, log) => {
    if (!planId) throw new Error("this session isn't linked to a planned workout");
    const current = queryClient.getQueryData(perfKey) || {};
    const next = { ...current, exercises: { ...(current.exercises || {}), [exerciseId]: log } };
    await workoutAPI.savePerformance({ workoutId: planId, workoutDate: date, performanceData: next });
    queryClient.setQueryData(perfKey, next);
  };

  const withIds = exercises.map((e, i) => ({ ...e, id: `${i}` }));
  return (
    <div className="exercises-section">
      <div className="exercises-head">
        <h4>Exercises ({exercises.length})</h4>
        {!workout.completed && (
          <button className="btn btn-primary" onClick={() => setGym(true)}><Play size={16} /> Start gym mode</button>
        )}
      </div>
      {gym && (
        <GymMode title={displayName(workout)} date={workout.date} exercises={withIds} coach={coach} logs={saved?.exercises || {}} onSave={save} onClose={() => setGym(false)} />
      )}
      {exercises.map((exercise, idx) => {
        const id = `${idx}`;
        return (
          <Fragment key={`${planId}-${idx}-${saved ? "loaded" : "new"}`}>
            <CoachSays text={movementNotes(coach, exercise.name).map((n) => n.text).join(" ")} size={28} />
            <ExerciseDetail
              exercise={{ ...exercise, id }}
              initialLog={saved?.exercises?.[id]}
              onSave={save}
            />
          </Fragment>
        );
      })}
    </div>
  );
}

const COMPLIANCE_LABEL = { on_target: "✓", close: "~", low: "low", high: "high", missing: "—" };

function IntervalSection({ workout, ftp }) {
  const intervals = parseJSONField(workout.intervals, []);
  const workoutId = workout.completed ? workout.id : null;
  const { data: ride } = useQuery({
    queryKey: ["intervals", workoutId],
    enabled: Boolean(workoutId),
    queryFn: async () => (await workoutAPI.getIntervals(workoutId)).data,
  });
  const actuals = ride?.intervals || [];
  if (!Array.isArray(intervals) || intervals.length === 0) return null;
  const planFtp = workout.prescribed_ftp || workout.plan?.prescribed_ftp || ftp;
  const hasActuals = actuals.length > 0;
  const workNote = workVsPlan(ride?.work, planFtp);
  return (
    <>
      <div className="intervals-section">
        <h4>{hasActuals ? "Target vs actual power" : "Power Profile"}</h4>
        {workNote && <p className={`work-note ${workNote.tone}`}>{workNote.text}</p>}
        <IntervalVisualizer intervals={intervals} ftp={planFtp} actuals={actuals} />
      </div>
      <div className="intervals-table-section">
        <h4>Interval Breakdown</h4>
        <div className="table-scroll">
          <table className="intervals-table">
            <thead>
              <tr>
                <th>Interval</th>
                <th>Duration</th>
                <th>Target</th>
                {hasActuals && <th>Actual</th>}
                {hasActuals && <th>Δ</th>}
                <th>Cadence</th>
              </tr>
            </thead>
            <tbody>
              {intervals.map((interval, idx) => {
                const a = actuals.find((r) => r.interval_index === idx);
                return (
                  <tr key={idx}>
                    <td>
                      <strong>{interval.name || `Interval ${idx + 1}`}</strong>
                    </td>
                    <td>
                      {interval.duration
                        ? `${Math.floor(interval.duration / 60)}:${String(interval.duration % 60).padStart(2, "0")}`
                        : "N/A"}
                    </td>
                    <td>{resolvePowerTarget(interval.powerTarget, planFtp)?.label || "N/A"}</td>
                    {hasActuals && <td>{a?.actual_avg_w != null ? `${Math.round(a.actual_avg_w)}W` : "—"}</td>}
                    {hasActuals && (
                      <td className={`compliance ${a?.compliance || ""}`}>
                        {a?.deviation_pct ? `${a.deviation_pct > 0 ? "+" : ""}${a.deviation_pct}%` : ""}{" "}
                        {COMPLIANCE_LABEL[a?.compliance] || ""}
                      </td>
                    )}
                    <td>
                      {interval.cadenceTarget ? `${interval.cadenceTarget.min}-${interval.cadenceTarget.max} rpm` : "N/A"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function WorkoutDetailView({ workout, ftp }) {
  const routine = isRoutineType(workout.type) || flattenExercises(workout).length > 0;
  const cardio = isCardioType(workout.type);
  const notes = workout.plan?.notes ?? workout.notes;

  return (
    <div className="workout-detail-content">
      {notes && (
        <div className="workout-notes-top">
          <h4>Workout Description</h4>
          <p>{notes}</p>
        </div>
      )}

      <div className="workout-header">
        <h3>{workout.completed && workout.plan ? `Completed as: ${workout.name}` : displayName(workout)}</h3>
        {workout.completed ? (
          <span className="status-badge completed">
            ✓ Completed{workout.execution_score != null ? ` · execution ${workout.execution_score}/10` : ""}
          </span>
        ) : (
          <span className="status-badge planned">Planned</span>
        )}
      </div>

      <CoachSays text={coachScript(workout)?.opening} />

      <div className="workout-summary">
        <div className="summary-item">
          <Clock size={18} />
          <div>
            <span className="label">{workout.completed ? "Duration" : "Planned"}</span>
            <span className="value">{minutes(workout)} min</span>
          </div>
        </div>
        {tssLabel(workout) && (
          <div className="summary-item">
            <Target size={18} />
            <div>
              <span className="label">TSS</span>
              <span className="value">{tssLabel(workout)}</span>
            </div>
          </div>
        )}
        {workout.targetRPE_min && (
          <div className="summary-item">
            <TrendingUp size={18} />
            <div>
              <span className="label">Intensity</span>
              <span className="value">
                RPE {workout.targetRPE_min}-{workout.targetRPE_max}
              </span>
            </div>
          </div>
        )}
      </div>

      {routine && <ExerciseList workout={workout} />}
      {cardio && <IntervalSection workout={workout} ftp={ftp} />}

      <AskCoach date={workout.date} key={workout.key} />
    </div>
  );
}

export default WorkoutCalendar;
