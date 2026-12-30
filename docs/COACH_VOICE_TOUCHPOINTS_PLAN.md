# Coach Voice Touchpoints: Plan

**Status:** Phases 0-3 built and approved for release (2026-12-29); Phase 4 (replies and daily follow-ups) not started.
**Written:** 2026-12-27, from the code on `main` and a copy of the live data.

**As built (athlete feedback 2026-12-29: same context as the planner, deeper science, an evolving coach):**
- `src/utils/coach_script.py` writes a week from one shared, cached briefing: the planner's context and research notes, the
  conversation that produced the plan, and the plan. It uses whichever model was chosen for that
  week's coaching session (Opus if none was recorded).
- Lessons are planned across the week first, then recorded in `coach_lessons`; a lesson for a session that never happened
  can be taught again. Ride anchors also allow "minute N" within an interval.
- Zwift shows a message for about 10 seconds: messages are at most 90 characters, 12 seconds apart, and longer thoughts
  are split into parts. `duration` is not used.
- Gym mode shows the opening on its own card first, then a note on each movement and during rests and holds.
- About $0.10 per ride with Opus; a full week is about $1. Rewrite a saved week with
  `maintenance coach-messages --week YYYY-MM-DD`.

## 1. Goal

The athlete should feel they have a coach, not a chat window used once a week. The coach is there in every workout: saying
why the work matters, teaching the principles and science behind it, and remembering what happened last time.

**Messages shown during the workout are the main channel.** The athlete reads those, but often starts a session from its name
without opening the overview. Nothing important may live only in an overview.

This is about the coach's **writing voice**. Spoken audio is the other plan.

## 2. Decisions

| Question | Decision |
|---|---|
| News, sports, quotes and weather in Zwift files | Remove all of it. Only the coach talks. |
| How much the coach talks on the bike | Moderate: each work interval start and finish, mid-interval on long efforts, every 3-5 minutes when easy. |
| Where coaching is delivered | In the workout first. Overviews are a backup. |
| Teaching | Wanted: coaching methods and the science behind decisions, where relevant to the workout. |
| Where dev builds are tested | On the Mac, also reachable from the phone. Production keeps running unchanged. |

## 3. What happens today

**Strength and mobility**

- There is no field for "why", so the coach writes it into `sets[].notes` next to form cues. Gym mode shows all of it under
  "Cues", which has a small fixed height.
- Strength and mobility workouts are saved with empty workout-level `notes`.
- Gym mode has a rest countdown after every set and timed holds, with no coaching in either.

**Zwift files** ([zwift_workout_generator.py](../src/utils/zwift_workout_generator.py))

- Text events come from [dynamic_workout_content.py](../src/utils/dynamic_workout_content.py): weather, news and quotes, picked
  at random and spread evenly by time. Nothing refers to the workout being ridden.
- The 05:00 sync task regenerates today's file each morning to fetch fresh headlines.
- **Bug:** messages are not XML-escaped. A `&` in a headline produces invalid XML: 30 of the 75 files generated from October
  to late December fail a strict XML parse. Zwift has loaded at least one of them, so this has not been visibly breaking rides.
  The workout name and description are not escaped either.

## 4. Design

### 4.1 Principles

- **One coach, connected.** Messages refer to real history: the last session of this kind, the last logged weight, what was
  said in the weekly chat, days to the goal.
- **Explain while doing.** The reason for a movement arrives when it is being done.
- **Short when it is hard.** Teaching goes in warm-ups, rests, holds, recoveries and long easy riding, never mid-sprint.
- **Coach and cues are different things.** Cues say what to do with your body. The coach says why, and how it is going.
- **Honest.** Only facts in the prompt context. Say when evidence is mixed. No invented studies, numbers or citations, and no
  promises that an exercise will prevent injury.

### 4.2 Where the coach speaks

| Where | Moment | What |
|---|---|---|
| Zwift | First minutes | Follow-up on the last session, what today is, why it matters |
| Zwift | End of warm-up | What a good session looks like, and any bail-out rule |
| Zwift | Work intervals | Start: one focus. Middle (3 min or longer): a check-in. Last 30-45 s: encouragement |
| Zwift | Recoveries and long easy riding | A lesson in short pieces, form, fuelling, the goal ahead |
| Zwift | Cool-down | Wrap-up and what to do next |
| Gym mode | Opening card | Follow-up, and what today is for |
| Gym mode | First set of a movement | Why this movement, this week |
| Gym mode | Rest countdown and long holds | Lessons and encouragement, at most about one per movement |
| Gym mode | Finish screen | Wrap-up, then "How did that feel?" with one tap and an optional note |

In gym mode the coach has its own block with the coach avatar, separate from "Cues", shown without a tap. Each movement and
its main button must still fit one screen.

Zwift already shows target power and countdown, so messages should not just repeat them.

**Runs and outdoor rides** have no in-workout screen in this app. They get the Why on the Today page and print view, and the
next workout's follow-up covers how they went.

### 4.3 Teaching

Each workout carries one or two lessons at most, tied to what is being done: what VO2max intervals train, why hard days are
spaced out, why the lowering phase of a lift is slow, why so much riding is easy.

- A `coach_lessons` table records topic, depth, date and workout. The coach does not repeat itself, and returns to a topic
  later at more depth.
- A lesson counts as taught only when the workout is completed.
- Lessons draw on `knowledge/rag_context/` and well-established principles, under the honesty rule above. Review those source
  notes before relying on their research claims.

### 4.4 Connection between workouts

- **Follow-up:** the 05:00 rebuild rewrites today's opening messages from the latest synced results (after the 22:30 sync):
  how the last related session went, anything flagged in readiness, any reply left on a finish screen. The rest of the script
  stays as saved.
- **Replies:** finish-screen answers are stored by date and workout name (workout rows are replaced on re-import and plan
  re-save), shown to the coach in the weekly chat, and used in later messages. Ride comments typed in TrainingPeaks already
  reach the coach and feed follow-ups the same way.

### 4.5 How it is built

**Reasons, from the plan.** The model call that chooses the session also writes:

- `workout.why` (all types): 2-3 sentences. Stored in a new `proposed_workouts.why` column.
- `exercise.why`: optional, one sentence, only for a specific reason. Stored inside the existing `sections` JSON.
- `sets[].notes`: form cues only, at most two, short.

Put these rules in the task section of `build_workout_generation_prompt`, **not** in
`knowledge/rag_context/json_output_requirements.md`. Knowledge retrieval at generation is capped at 6,000 tokens and already
uses 5,997, so adding text there silently drops schema chunks. Add a test that the strength and mobility schema still arrives.
`build_surgical_edit_prompt` must update `why` when a session or movement changes.

**A separate "coach script" pass** turns those reasons into timed messages, one per workout, when a plan is saved. It runs in
the background and keeps plan generation from getting longer (that response has been truncated before).

- **Inputs:** the workout, its `why`, week rationale, place in the training block, goals, the last comparable session, strength
  log, lessons already taught, coaching personality.
- **Output:** JSON messages with an anchor, not a time. Rides: `{interval_index, "start" | "middle" | "end", message}`. Gym:
  `{exercise, "intro" | "rest" | "hold" | "finish", message}`. Code places them; the model does no arithmetic.
- **Stored** in `proposed_workouts.coach_script` with a hash of the workout structure, so rebuilding a file gives the same words
  at no cost. Use the next free migration number.

**Rules enforced in code**

- Escape with `xml.sax.saxutils`; keep Zwift messages ASCII.
- Start with a 100-character limit and tune it after reading real messages on screen.
- At least 15 seconds between Zwift messages, never past the end of their interval, and a cap per ride.
- If the model call fails or returns bad JSON, build plain messages from the workout and its `why` and record a warning with
  `record_event`. Saving a plan must never fail because of commentary.

**Cost:** a few cents per workout at Sonnet-class pricing (rough estimate). Record usage with the script and show it next to
the plan's generation cost.

**News code:** the 05:00 task keeps rebuilding today's file (it re-scales watt targets if FTP changed) but makes only the
follow-up model call and no news calls. Delete the news module, its setup and preview scripts and `NEWS_API_KEY` docs. Before
removing any dependency, run the tests in a clean virtualenv (see `AGENTS.md`).

**Limit:** messages are written ahead of time. They cannot react to how a ride is going while you ride it.

## 5. Delivery

Each phase is usable on its own.

| Phase | Work | Done when |
|---|---|---|
| 0 | Escape all text in `.zwo` output | A file whose name and messages contain `& < > " '` parses |
| 1 | `why` fields, clean cues, coach script, coach block in gym mode | A generated strength session explains itself during sets and rests |
| 2 | Coach script in Zwift files, remove news, Admin "regenerate" | A regenerated file contains only coaching, identical on a second run |
| 3 | Lesson memory | A second week builds on the first without repeating it |
| 4 | Finish-screen replies and daily follow-ups | A reply on Monday is picked up in a later workout |

**Optional later:** once voice coaching has spoken output, let gym mode read the coach's messages aloud.

## 6. Testing before production

The production app is used daily, so nothing reaches it until tested. Deploys happen only when
`deploy_to_beelink.sh` is run after a merge to `main`.

**Dev instance on the Mac** (add `bin/dev.sh`; `bin/start_app.sh` still starts the retired Streamlit app):

- Run `./sync_db_from_beelink.sh`, copy the result to `data/dev.db` and set `FITNESS_DB_PATH` to it, so migrations and test
  plans only touch the copy.
- Set `ZWIFT_WORKOUTS_DIR` to a separate `Dev` folder inside the Zwift workouts folder. A local `.env` may point at the real
  folder, where dev files would mix with the live week.
- API on port 8000, `npm run dev -- --host` on port 3000. Phone access is over Tailscale.
- **Log real training in production.** Anything entered in dev stays in the dev copy.

**Checks**

- Automated: XML parses; message spacing and bounds; fallback when the model fails; migration on a fresh and an existing
  database; coach messages shown apart from cues.
- On the bike: ride one short and one key dev workout in Zwift. Can each message be read in time? Is the amount right? Does it
  sound like a coach?
- In the gym: run a generated strength and mobility session in gym mode on the phone.
- Before Phase 1 ships: review sample messages for one full week and adjust the voice.

**Release:** pull request, CI green, merge, deploy after the week's last session. The deploy script backs up the database, and
`--version <sha>` rolls back. New wording applies to plans saved after the deploy.
