# Coach Voice Touchpoints: Plan

**Status:** Planned; not started. Build after [voice coaching](VOICE_COACHING_IMPLEMENTATION_PLAN.md), except Phase 0 below, which can ship any time.
**Written:** 2026-12-27, from the code on `main` and a copy of the live data.

## 1. Goal

The athlete should hear from the coach in every workout, on purpose:

- **Strength, mobility, yoga and runs:** a short **Why** that ties the session and its movements to real training (for example,
  why a hamstring stretch follows this week's Romanian deadlifts). Cues go back to being only cues.
- **Indoor rides:** the Zwift on-screen text is the coach in the room: why this ride, what success looks like, and support
  through the intervals.

This is about the coach's **writing voice**. Spoken audio is the other plan.

## 2. Decisions

| Question | Decision |
|---|---|
| News, sports, quotes and weather in Zwift files | Remove all of it. Only the coach talks. |
| How much the coach talks on the bike | Moderate: each work interval start and finish, mid-interval on long efforts, every 3-5 minutes when easy. |
| Where dev builds are tested | On the Mac, also reachable from the phone. Production keeps running unchanged. |

## 3. What happens today

**Strength and mobility**

- There is no field for "why", so the coach writes it into `sets[].notes` next to form cues. Gym mode shows all of it under
  "Cues", which has a small fixed height.
- Strength and mobility workouts are saved with empty workout-level `notes`, so there is no session-level explanation either.

**Zwift files** ([zwift_workout_generator.py](../src/utils/zwift_workout_generator.py))

- Text events come from [dynamic_workout_content.py](../src/utils/dynamic_workout_content.py): weather, news headlines and
  summaries, and quotes, picked at random and spread evenly by time. Nothing refers to the workout being ridden.
- The 05:00 sync task regenerates today's file each morning to fetch fresh headlines.
- **Bug:** messages are not XML-escaped. A `&` in a headline produces invalid XML: 30 of the 75 files generated from October
  to late December fail a strict XML parse. Zwift has loaded at least one of them, so this has not been visibly breaking rides.
  The workout name and description are not escaped either.

## 4. Design

### 4.1 "Why" for strength, mobility, yoga and runs

**Plan JSON** (written by the same model call that chooses the session, so the reason given is the real one):

- `workout.why`: 2-3 sentences. What the session is for and how it fits this week.
- `exercise.why`: optional, one sentence. Only when it connects to something specific: a ride or lift this week, a goal, a
  logged weight, an injury risk. No generic filler on every movement.
- `sets[].notes`: form cues only. At most two, short, about what to do with your body.

A `why` may only mention sessions, numbers and history that are in the prompt context.

**Prompt changes**

- Put these rules in the task section of `build_workout_generation_prompt`, **not** in
  `knowledge/rag_context/json_output_requirements.md`. Knowledge retrieval at generation is capped at 6,000 tokens and already
  uses 5,997, so adding text there silently drops schema chunks. Add a test that the strength and mobility schema still arrives.
- In `build_surgical_edit_prompt`, require an updated `why` when a movement or session changes.

**Storage:** exercise `why` travels inside the existing `sections` JSON. The workout `why` needs a `proposed_workouts.why`
column (next free migration number).

**Where it shows**

- Gym mode: session why on the opening screen. Exercise why as its own "Why" block, separate from "Cues", collapsed on small
  screens so each movement still fits one screen.
- Calendar detail, Today page, print view and the copy-as-text export.

Plans already saved are not rewritten; they display as they do now.

### 4.2 Coach commentary in Zwift files

**A separate "ride script" pass**, run when a plan is saved, one per bike workout. Keeping it out of plan generation avoids
making that response longer (it has been truncated before).

- **Inputs:** interval list (index, name, duration, target), workout notes, week focus and rationale, where this sits in the
  block, goals with days remaining, the last comparable session from the progression ledger, coaching personality.
- **Output:** JSON cues of `{interval_index, anchor: "start" | "middle" | "end", message}`. Code turns anchors into times;
  the model never does arithmetic.
- **Stored** in `proposed_workouts.coach_script` (same migration) with a hash of the intervals. Rebuild the script only when
  the intervals change, so regenerating a file gives the same words and costs nothing.

**What the coach says**

| Moment | Content |
|---|---|
| First minute | What today is and why it matters (2-3 messages) |
| End of warm-up | What a good session looks like, and any bail-out rule from the workout notes |
| Work interval | Start: one thing to focus on. Middle (3 min or longer): a check-in. Last 30-45 s: encouragement |
| Recovery | How to use it and what is next |
| Long easy riding | Every 3-5 min: form, fuelling, cadence, why the aerobic work matters, the goal ahead |
| Cool-down | Wrap-up and what to do next (food, tonight's mobility) |

Zwift already shows the target power and countdown, so messages should not just repeat them.

**Rules enforced in code**

- Escape with `xml.sax.saxutils`; keep messages ASCII.
- Start with a 100-character limit and tune it after reading real messages on screen.
- At least 15 seconds between messages, never past the end of their interval, and a cap per ride.
- If the model call fails or returns bad JSON, build plain cues from the interval names and workout notes and record a warning
  with `record_event`. Saving a plan must never fail because of commentary.

**Daily refresh:** keep the 05:00 rebuild of today's file, because it re-scales watt targets if FTP changed, but build from the
stored script with no model or news calls. Then delete the news code, its setup and preview scripts, and `NEWS_API_KEY` docs.
Before removing any dependency, run the tests in a clean virtualenv (see `AGENTS.md`).

**Limit:** scripts are written in advance. They cannot react to how the ride is actually going.

## 5. Delivery

| Phase | Work | Done when |
|---|---|---|
| 0 | Escape all text in `.zwo` output | A file whose name and messages contain `& < > " '` parses |
| 1 | `why` fields: prompt, migration, save, UI | A generated plan has clean cues and a Why that shows in gym mode |
| 2 | Ride script pass, generator, daily refresh, Admin "regenerate" | A regenerated file contains only coaching, identical on a second run |
| 3 | Delete the news code, update docs | Tests pass in a clean virtualenv |

**Optional later:** once voice coaching has spoken output, reuse it for a "Read aloud" button on the Why block.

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

- Automated: XML parses; cue spacing and bounds; fallback when the model fails; migration on a fresh and an existing
  database; Why shown apart from cues.
- On the bike: ride one short and one key dev workout in Zwift. Can each message be read in time? Is the amount right?
- In the gym: open a generated strength and mobility session in gym mode on the phone.

**Release:** pull request, CI green, merge, deploy after the week's last session. The deploy script backs up the database, and
`--version <sha>` rolls back. New wording applies to plans saved after the deploy.
