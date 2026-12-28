<p align="center">
  <img src="docs/images/banner.jpg" alt="Coach Claude: computed training load, measured execution, and an AI coach that plans inside the numbers" width="100%">
</p>

<p align="center">
  <a href="https://github.com/SneakyAnalytics/fitness_tracker/actions/workflows/docker.yml"><img alt="Build" src="https://github.com/SneakyAnalytics/fitness_tracker/actions/workflows/docker.yml/badge.svg"></a>
  <img alt="Python 3.12" src="https://img.shields.io/badge/Python-3.12-2c5f2d?logo=python&logoColor=white">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-API-2c5f2d?logo=fastapi&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-4a7c7e?logo=react&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-13_migrations-4a7c7e?logo=sqlite&logoColor=white">
  <img alt="Claude Opus 5" src="https://img.shields.io/badge/Claude-Opus_5_·_tool_use-b8956a">
  <img alt="Docker" src="https://img.shields.io/badge/Docker-GHCR_images-4a7c7e?logo=docker&logoColor=white">
</p>

<p align="center">
  <b><a href="#-the-sports-science">The science</a></b> ·
  <b><a href="#-the-ai-coach">The AI coach</a></b> ·
  <b><a href="#-architecture">Architecture</a></b> ·
  <b><a href="#-engineering-notes-lessons-from-real-data">Engineering notes</a></b> ·
  <b><a href="#-running-it">Running it</a></b>
</p>

---

**Coach Claude** is the training system I train with every day. It pulls my rides, runs, strength sessions and Garmin biometrics from TrainingPeaks every night. It also:

- models fitness and fatigue
- scores how precisely each structured workout was executed
- prescribes next week's training with an AI coach that works inside the numbers rather than inventing them
- writes the week as Zwift workout files that land on my bike computer at 5 AM Monday

It began as a weekend project in January 2025 and has grown around the questions I kept asking of my own training: am I actually getting fitter, was that session executed well, and what should next week be? Each answer pushed the design toward one rule: **a language model should reason over numbers, never be the source of them.**

> **The principle the design is built on:** compute everything that can be computed. Fitness, fatigue, ramp rate, execution quality and FTP are deterministic. The language model reasons, asks questions and explains, but it works inside numbers it is handed and never grades or invents them.

| 21 months | 762 | 738 | 5,898 | 837 | 186 |
|:---:|:---:|:---:|:---:|:---:|:---:|
| continuous data, Feb 2025 → today | completed workouts | FIT files parsed (Zwift + Garmin) | daily biometric records (HRV · RHR · sleep · Body Battery) | prescribed sessions across 85 planned weeks | automated tests run on every push |

<p align="center">
  <img src="docs/images/calendar.jpg" alt="Training calendar: a completed week with execution scores on each structured session, commutes and saunas recorded as unplanned" width="100%">
</p>
<p align="center">
  <sub><i>A week on the calendar: a forecast chip on every day (wet days tinted), a badge per session type, and each structured ride's computed execution score. Commutes and saunas are matched to the plan or marked as unplanned.</i></sub>
</p>

---

## 🖥 The app

The training app is built to be used daily, on a laptop at the desk or a phone on the trainer, and to explain itself.

| Area | What it does |
|---|---|
| **Today** | The home page: a greeting with the day's forecast, *Today's call*, today's sessions (one tap opens the workout in the calendar), the week's load against the plan, the next three days and the next goal. On a phone there is a bottom tab bar, and the app can be added to the home screen. |
| **Calendar** | A *this week* strip (load against the plan's TSS band, planned sessions done or missed, unplanned extras, rain ahead), then the week with a forecast chip on each day, a badge per session type, execution scores, and `?week=` deep links to any week, and a **Print / share** page: one clean sheet of the week's plan to print, save as a PDF or copy as text for a message. Open a day for a hero header and the full session: target-vs-actual power chart, interval breakdown, and for strength and mobility days every movement with its own countdown timer. Any day has an **Ask the coach** thread for fueling, substitutions or "what is this movement?" Clicking a session scrolls straight to its detail, and a planned strength session has a full-screen **gym mode**: one movement at a time with the plan's cues for the set you are on, photos and step-by-step instructions for the movement (matched to the open Free Exercise DB), what you lifted last time with a suggested next weight, a weight-and-reps box for every set, and a rest countdown that beeps and vibrates. Everything for a movement fits one phone screen (the photo shrinks to make room) and the main action, whether that is Set done, Start or Next, is always in the same fixed spot at the bottom. Timed holds (stretches, mobility) get one big timer instead: it runs each side and set in turn, with a short switch gap, and beeps at the end of each. Saves retry quietly instead of blocking you. |
| **Weekly review → coach** | Sunday starts with a review step (confirm each session against its planned workout, with an optional note on why you changed it, which the coach reads so a swap isn't mistaken for a missed session), then the coaching conversation, then the saved plan, which becomes Zwift files. The coach has an avatar that rocks and sends out rings while it answers; a referee whistle sounds when the plan is saved (there is a mute switch). |
| **Dashboard** | *Today's call* (green light, easy or rest, from readiness and form), the KPI tiles, weekly load and fitness charts, a **consistency** ribbon, **readiness over time** (HRV, resting HR, sleep and Body Battery with a 7-day average against your own baseline), **achievements** as medals with a countdown to the next target, a **Performance Manager** chart (fitness, fatigue and form for 90 days, then the next four weeks projected from the saved plan, with the projected low point and form on the next goal date), a **power-to-weight** card with the gap to the W/kg goal, the power curve, and a card per kind of key session, easiest to hardest, with a watts / % of FTP toggle and a dashed line for what the plan asked for. |
| **Power, by duration** | *Best power* shows the best 5 s / 1 min / 5 min / 20 min / 60 min over the last 90 days against the 90 before, the best ever, and a 12-month trend. The year-ago comparison fills itself in once the ride archive reaches back that far. Hover any interval on the target-vs-actual chart and the whole interval lights up with its target, what was ridden and how far off the band it was. |
| **Strength log** | Every logged set is kept by exercise name, so the coach sees `Goblet Squat: 45 lb × 10, 10, 8 → 50 lb × 10, 10, 10` and prescribes real weights (about +5% once every set reaches the top of the rep range) instead of "moderate". It is in the coach's context and available through a `get_strength_history` tool. |
| **Compare rides** | Overlay any two rides (it starts with the newest ride and the previous one of the same name): 30-second power and heart rate on one time axis, a side-by-side summary with differences, and the prescribed intervals lined up, so "is this session getting easier?" has an answer. |
| **Admin** | Problems and updates from background work (with dismiss), moving or removing a ride file, deleting a workout, managing goals, and rebuilding a week's Zwift files. |
| **Self-explaining numbers** | Hover (or tap, or focus) any KPI tile for what it means, a plain-language reading of today's value, and a link to the **metric guide**: how each number is calculated here, how to read it, what the coach does with it, and where it misleads. |
| **Look and feel** | Chakra Petch display type over Inter, a topographic page background, commissioned badge art for every section and session type, light and dark themes that follow the device, and quiet motion that respects reduced-motion settings. |

<p align="center">
  <img src="docs/images/workout.jpg" alt="An opened workout: the cycling badge as a hero on a dark forest header, with the session title and type, minutes and TSS chips" width="100%">
</p>

<p align="center">
  <img src="docs/images/interval-hover.jpg" alt="Hovering an interval on the target-vs-actual chart highlights the whole interval and shows its duration, target and what was ridden" width="88%">
</p>
<p align="center">
  <sub>Hover an interval: the whole block lights up, with its target, what was ridden and whether it landed in the band.</sub>
</p>

<p align="center">
  <img src="docs/images/kpi-hover.jpg" alt="Hovering the Form (TSB) tile: a card explains the metric, reads today's value as Fresh, and links to the full explanation" width="88%">
</p>
<p align="center">
  <sub><i>Hover any KPI tile: what it measures, what today's value means, and a link to the full explanation.</i></sub>
</p>

<p align="center">
  <img src="docs/images/dark.jpg" alt="The dashboard in dark mode" width="88%">
</p>
<p align="center">
  <sub><i>Dark mode: the dashboard panels were already dark; the rest follows.</i></sub>
</p>

---

## 🔬 The sports science

### 1. Training load: the Performance Manager model

Daily Training Stress Score (TSS) feeds two exponentially weighted moving averages. They are the Coggan Performance Manager simplification of Banister's impulse-response model:

$$
\text{CTL}_t = \text{CTL}_{t-1} + \frac{\text{TSS}_t - \text{CTL}_{t-1}}{42}
\qquad
\text{ATL}_t = \text{ATL}_{t-1} + \frac{\text{TSS}_t - \text{ATL}_{t-1}}{7}
\qquad
\text{TSB}_t = \text{CTL}_{t-1} - \text{ATL}_{t-1}
$$

- **CTL** is chronic load, or "fitness".
- **ATL** is acute load, or "fatigue".
- **TSB** is "form".

The series is rebuilt from all of history into `training_load_daily` after every sync ([`training_load.py`](src/utils/training_load.py)). TSS comes from TrainingPeaks, never from the language model.

### 2. Periodization: next week's load is derived, not invented

[`periodization.py`](src/utils/periodization.py) turns the current state into a hard TSS band for next week:

- **Build weeks:** the band is solved analytically for a **CTL ramp of +2 to +4 per week** (see the formula below).
- **Recovery weeks:** after **3 consecutive build weeks**, the band drops to **60–70 %** of the recent average (a 3:1 mesocycle).
- **Tapers:** load steps down into dated goal events from the goals table.

Holding a constant daily load $d$ for 7 days moves CTL to $\text{CTL}\cdot k + d(1-k)$, where $k = (1-\tfrac{1}{42})^7$. So the weekly load for a target CTL change $\Delta$ is

$$
\text{TSS}_{\text{week}} = 7 \cdot \frac{\text{CTL} + \Delta - \text{CTL}\cdot k}{1-k}
$$

The coach plans inside this band, and every generated plan is **checked against it**. A plan outside the band goes back to the model to fix, and is flagged before saving if it still misses. Weekly load follows a ramp with a recovery week after every third build week, instead of being picked fresh each time.

### 3. Execution scoring: measured, not judged

Execution quality is **measured, not judged by a language model**: a model grading a ride from a prose description can mark a perfectly executed ERG ride down, but a computed number can't. [`erg_execution.py`](src/utils/erg_execution.py) does the measuring:

<table>
<tr>
<td width="55%" valign="top">

- **Alignment.**
  - Zwift stamps a FIT lap at every `.zwo` interval boundary. Laps are paired with prescribed intervals by duration, trying every count of leading extra laps, and accepted only if durations agree within 10 %.
  - Without laps, the prescribed power profile is **slid along the 1 Hz power series** to the offset with the least error, so a pre-ride spin doesn't shift every interval.
- **Deviation.**
  - Deviation is **0 inside the target band**. Outside it, deviation is the percentage beyond the nearest band edge.
  - Points per interval: ≤ 5 % → 1.0, ≤ 10 % → 0.7, ≤ 20 % → 0.3, otherwise 0.
  - The score is the **duration-weighted** mean over work intervals, out of 10.
- **Systematic-offset detection.** ERG mode holds *fraction × Zwift's FTP*. If every work interval misses in the same direction by ≥ 2 % with ≤ 2 % spread, the cause is an FTP-setting mismatch, not the rider. The offset is removed before scoring and reported separately.
- **Narration.** The computed numbers go to Claude Sonnet as facts, and it writes the narrative. Every interval is persisted in `interval_results` (526 so far).

</td>
<td width="45%" valign="top">
<img src="docs/images/execution.jpg" alt="Target power band versus actual power for a 3x15 minute sweet spot session, with an interval-by-interval deviation table" width="100%">
</td>
</tr>
</table>

### 4. Which FTP the plan is written against

Zwift scales every `.zwo` by **its own** FTP, ignores `<ftpOverride>`, and only changes it after a ramp test or race. So a plan written against a different FTP produces watts that never match.

[`zwift_ftp.py`](src/utils/zwift_ftp.py) recovers Zwift's FTP from the rides themselves. Each FIT record carries the ERG `target_power`, and the system knows which FTP fraction it wrote for that interval:

$$
\text{FTP}_{\text{Zwift}} \approx \frac{\overline{\text{target watts}}}{\overline{\text{prescribed fraction}}}
$$

The app's FTP follows that value automatically. A Zwift FTP unchanged for 6 weeks raises a "test due" flag.

### 5. Progression, power curve and readiness

| Signal | How it's computed | Why it matters |
|---|---|---|
| **Progression ledger** | Every structured ride is classified by archetype (threshold, sweet spot, VO2max, over/under, tempo, endurance). For each one it records work-interval structure, average watts, normalized power, %FTP and execution score ([`progression.py`](src/utils/progression.py)). "Work" means the sustained hard blocks, judged by their prescribed targets, so openers and a Zone 2 flush don't count. Back-to-back hard pieces (an over-under written as 2 min under / 1 min over) are merged into one block first. | The coach sees a trajectory such as `3×12 @ 279W → 3×15 @ 284W` instead of an aggregate, and can progress *within* a type. Silent regressions become visible. |
| **Mean-max power curve** | Best rolling 5 s / 1 m / 5 m / 20 m / 60 m power per ride, compared over 90-day windows against the same window a year earlier. | Answers "am I fitter than last year?" with data. It also feeds a power-curve FTP estimate that flags divergence from the working FTP. |
| **Readiness** | Last 7 days of HRV, resting HR, sleep and Body Battery against a **60-day median baseline**, with plain-language flags (for example HRV ≤ −10 % or RHR ≥ +5 %). | Lets the coach tell a strategic recovery week from a reactive one. |

<p align="center">
  <img src="docs/images/dashboard.jpg" alt="Training dashboard: KPI tiles, today's call, weekly TSS and CTL charts, consistency ribbon, achievements as medals, best power over 90 days and key-session cards" width="75%">
</p>
<p align="center">
  <sub><i>The dashboard: load and readiness tiles, today's call, weekly TSS against end-of-week CTL, consistency, achievements and the 90-day power curve.</i></sub>
</p>

<p align="center">
  <img src="docs/images/best-power.jpg" alt="Best power: five cards (5 s, 1 min, 5 min, 20 min, 60 min) with this window's best, the change against the previous window, a 12-month trend and the best ever" width="88%">
</p>
<p align="center">
  <sub>Best power: this window against the last, a 12-month trend per duration, and the best ever.</sub>
</p>

<p align="center">
  <img src="docs/images/key-sessions.jpg" alt="Key sessions: a card per session type with latest average power, change since the last session, a trend line, best ever and execution dots" width="88%">
</p>
<p align="center">
  <sub><i>Key sessions, easiest to hardest: latest average power, change since last time and against the plan (the dashed line), the trend, the best ever and an execution dot per session. A toggle switches to % of FTP.</i></sub>
</p>

<p align="center">
  <img src="docs/images/readiness.jpg" alt="Readiness over time: HRV, resting heart rate, sleep and Body Battery, each with a faint daily line, a bold 7-day average, the baseline and the band behind the dashboard flags" width="88%">
</p>
<p align="center">
  <sub><i>Readiness over time: each day faint, the 7-day average bold, against your own baseline and the band the dashboard flags use.</i></sub>
</p>

<p align="center">
  <img src="docs/images/print-view.jpg" alt="The print and share view: a clean light page with the week's focus and each day's sessions, intervals and movements" width="60%">
</p>
<p align="center">
  <sub><i>Print / share: the week's plan on one clean page, ready for a PDF or a message.</i></sub>
</p>

---

## 🧠 The AI coach

The weekly session runs on **Claude Opus 5 with tool use**, so it looks things up instead of relying on whatever was packed into one giant prompt. It streams over Server-Sent Events, with the large, stable system prompt cached between turns.

| Tool | Answers |
|---|---|
| `get_training_load` | CTL / ATL / TSB over any range |
| `get_progression` | the archetype ledger above |
| `compare_to_period` | "how does now compare with *n* weeks ago?" |
| `get_readiness` | HRV / RHR / sleep against baseline |
| `get_week_detail`, `get_workout_intervals` | any week or interval-level ride |
| `search_prior_conversations` | earlier coaching sessions, so it doesn't ask twice |
| `get_goals`, `save_goal`, `update_goal` | the goals table: dated events with taper awareness |

**The Sunday loop**

1. **Review:** confirm the week's suggested matches between completed and planned sessions.
2. **Coach:** the coach recaps the week, checks load, readiness and progression, and asks two or three questions.
3. **Plan:** it writes next week inside the computed band. You ask for changes in plain language.
4. **Save:** the plan becomes Zwift `.zwo` files, plus guided strength and mobility sessions with per-movement timers in the app.

During the week, any day can be opened to **ask the coach about that session**, for example fueling, a shorter substitute, or "what is this movement?"

<p align="center">
  <img src="docs/images/review.jpg" alt="Weekly review step: each completed session confirmed against its planned workout, with execution scores" width="88%">
</p>

---

## 🏗 Architecture

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'primaryColor': '#eef3ec', 'primaryTextColor': '#1e4620', 'primaryBorderColor': '#2c5f2d', 'lineColor': '#4a7c7e', 'clusterBkg': '#f5f5f0', 'clusterBorder': '#b8956a', 'edgeLabelBackground': '#f5f5f0'}}}%%
flowchart LR
    subgraph Sources
        TP[TrainingPeaks<br/>web export]
        RX[TrainingPeaks<br/>strength feed]
        FIT[Garmin + Zwift<br/>FIT files]
        WX[Open-Meteo<br/>forecast]
    end

    subgraph Beelink["Home server (Windows · Docker)"]
        SYNC[Nightly sync<br/>Playwright, 22:30]
        LINK[Matcher<br/>Pacific date · sport aware]
        DB[(SQLite<br/>13 versioned migrations)]
        CALC[Training state<br/>load · periodization ·<br/>execution · readiness]
        API[FastAPI<br/>REST + SSE]
        WEB[React 19 app<br/>nginx]
    end

    LLM[Claude Opus 5<br/>tool use]
    ZW[Zwift on the Mac<br/>.zwo at 05:00]

    TP & RX & FIT --> SYNC --> LINK --> DB
    WX --> API
    DB <--> CALC
    CALC --> API
    DB <--> API
    API <--> LLM
    API --> WEB
    API -- weekly plan --> ZW
```

| Layer | Stack |
|---|---|
| Ingestion | Playwright (headless TrainingPeaks export + strength feed), `fitparse` for FIT, pandas |
| Storage | SQLite with an ordered migration runner and a `schema_version` table |
| Computation | Plain Python: no LLM in the numeric path |
| API | FastAPI: REST, Server-Sent Events for the coach, background jobs for sync and save |
| Frontend | React 19, Vite, react-router, TanStack Query, Recharts, Web Audio for sounds, self-hosted fonts |
| AI | Claude Opus 5 (coach, tool use, prompt caching), Claude Sonnet 5 (planned-ride narratives), Gemini (unplanned rides over an hour) |
| Delivery | GitHub Actions runs the tests, builds images and pushes them to GHCR. The server **pulls** a pinned commit, backs up the database first, and health-checks after. |
| Operations | Nightly sync, 05:00 Zwift delivery, a 10-minute Docker watchdog, and background failures surfaced in the UI |

---

## 📓 Engineering notes: lessons from real data

Building this against my own training data taught a few lessons that carry well beyond cycling. Most started as a number that looked slightly off, and most came down to a failure that returned nothing instead of raising an error: a wrong key or column came back empty and a broad `except` swallowed it. Longer write-ups are in [`AGENTS.md`](AGENTS.md).

- **Make failures loud.** A lookup that used the wrong column names returned nothing, the error was swallowed, and the fallback (an AI guess) quietly took over. Run every query against the real schema, and never catch broad exceptions around data lookups.
- **Validate what the model is given.** A weekly summary read a field that the data stored under a different name, so the planner saw zero load and reached for a default. A model will reason from a broken input without complaint; check inputs before they reach the prompt.
- **Convert to local time before joining.** Garmin and Zwift record UTC but TrainingPeaks days are Pacific, so an evening commute landed on the next day's sessions.
- **Read paths must not write.** A summary that attached a same-day ride file to sessions without one (and saved the link) once counted a long gravel ride twice: 735 TSS for a 520 TSS week. Derived joins belong in one matcher; summaries stay read-only.
- **Re-imports must preserve identity.** A nightly delete-and-reinsert dropped ids and the athlete's own decisions. Test idempotency by running everything twice.
- **Check the inputs before believing the trend.** "Work" intervals were picked by name, so a one-minute opener and an easy flush were counted, producing a 30 W "drop" in a sweet-spot session that never happened. Work is now the sustained hard intervals judged by their prescribed targets, with a test on that exact session.
- **A tolerance that hides a bias needs a chart that shows it.** Once the key-session cards drew planned power next to ridden power, nearly every type sat 8 to 11 W under plan. The likely cause is plans written for an FTP of 315 W while Zwift used about 305 W, which the target band and the 5% tolerance absorbed.
- **Treat a test as a changepoint.** Zwift's FTP only changes at a ramp test, but averaging the last three rides straddled it and read 314 W against a true 320 W. Rides before and after a test are different populations; let the athlete confirm the value Zwift shows.
- **Compute the state, then let the model reason.** "The coaching doesn't progress" looked like a prompt problem; it was a missing model of training load.

---

## 🚀 Running it

```bash
# API (http://localhost:8000)
python -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # TrainingPeaks + API keys
uvicorn src.api.app:app --reload

# Training app (http://localhost:5173, proxies /api to :8000)
cd frontend && npm install && npm run dev

# Tests
pytest -q && (cd frontend && npm test)
```

To try changes against a copy of your own data, without touching production, run `bin/dev.sh` (see the top of the script).

Production deployment, rollback, and Windows/WSL stability notes are in the [runbook](docs/deployment/RUNBOOK.md). Server addresses, usernames and folders are deliberately not in this repository: the deploy and sync scripts read them from a git-ignored `deploy.local.env` (template: [`deploy.local.env.example`](deploy.local.env.example)), and a test fails the build if one is committed. One-off maintenance (relinking FIT files, recomputing derived data) runs through `python -m src.utils.maintenance --help`.

<details>
<summary><b>Repository map</b></summary>

```
src/
  api/            FastAPI app + coach/review/dashboard routes (SSE)
  storage/        SQLite access, versioned migrations, FIT matching, goals, events
  utils/
    training_load.py    CTL/ATL/TSB, power curve, FTP estimate, readiness
    periodization.py    next week's TSS band (ramp, 3:1 deload, taper)
    erg_execution.py    lap/time-series alignment and execution scoring
    zwift_ftp.py        Zwift FTP from ERG targets
    progression.py      per-archetype progression ledger
    coach_tools.py      tools exposed to the coach
    ai_chat_session.py  the weekly coaching session
    trainingpeaks_sync.py, nightly_sync.py, week_review.py
frontend/         React 19 app: pages (calendar, coaching, dashboard, metric guide, admin), components,
                  lib/ (metric glossary, readiness call, sounds, theme, weather)
tests/            pytest suite (98) · frontend/src/**/*.test.js (88)
docs/             runbook, architecture notes, images
```
</details>

---

<p align="center">
  <sub>Built and ridden in the Pacific Northwest 🌲 · by <a href="https://github.com/SneakyAnalytics">Jacob Robinson</a></sub>
</p>
