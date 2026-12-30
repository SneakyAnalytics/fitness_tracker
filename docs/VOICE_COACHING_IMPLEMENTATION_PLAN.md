# Voice Coaching: Architecture & Implementation Plan

**Status:** Phases 0-2 deployed (2026-12-27 to 29); live voice (Phases 3-5) not started  
**Audience:** IDE coding agent / implementer  
**Repository:** `SneakyAnalytics/fitness_tracker`  
**Last reviewed:** 2026-12-25

## Pre-implementation findings (added 2026-12-27)

Checked against `main`. Resolve these before the phase that needs them.

- **Microphone needs HTTPS (before Phase 1).** The app is served over plain HTTP, and browsers only expose the microphone on
  HTTPS or `localhost`, so recording would not work from a phone. `tailscale serve` can provide HTTPS on the private network,
  for production and for phone testing of dev builds.
- **There is no authentication (§10).** The API has no auth middleware and allows all CORS origins; the private network is the
  only access control. Treat per-user limits as app-wide limits and do not expose these routes publicly.
- **Speech services are Google.** Transcription was changed from OpenAI to Google (§5.1): the key is already configured and
  it keeps one bill. Usage and cost are shown in the chat (§12.1).
- **A second chat surface exists.** "Ask coach" on a calendar day (`/coach/ask`, `AskCoach.jsx`) is not covered here. Decide
  whether it gets voice too.
- **Migration numbers:** use the next free one; [coach voice touchpoints](COACH_VOICE_TOUCHPOINTS_PLAN.md) also adds one.
- **Testing:** follow §6 of that document (dev instance on a copy of the data).

## 1. Goal and non-negotiable decisions

Add two complementary voice experiences to the existing weekly coaching workflow:

1. **Hybrid voice in chat (first release):** athlete records a message, reviews/corrects its transcript, sends it through the existing coach, and can optionally hear the coach's response.
2. **Immersive live voice (later release):** a dedicated hands-free, low-latency voice screen with streaming audio, natural turn-taking, interruptions, captions and reconnect handling.

The existing coaching system remains authoritative. Claude/Gemini selections, prompts, tools, training context, plan-generation logic, review/edit behavior and explicit plan-save workflow must remain the source of coaching decisions.

**The live voice provider is an audio interaction layer, not a replacement coach.** It must not independently prescribe training, alter a plan, decide readiness, or save a plan. Every substantive athlete turn must be submitted to the existing backend coaching workflow. The canonical answer and plan remain in the existing coaching session.

Provider direction:
- Hybrid transcription: Google `gemini-transcribe-1`, behind a provider interface.
- Hybrid speech output: browser `SpeechSynthesis` initially; no server-side TTS dependency for MVP.
- Immersive voice proof of concept: Google Gemini Live Interactions API, starting with `gemini-live-1` (not a commitment to a permanent vendor).
- Keep the live provider replaceable. Do not couple coach session/business logic to Google's SDK or wire protocol.

## 2. Current repository facts to preserve

The current implementation uses React 19, FastAPI, SQLite, SSE and existing Claude/Gemini provider integrations.

Relevant files:
- `frontend/src/pages/WeeklyCoaching.jsx` — current weekly coaching page and UI state.
- `src/api/coach_routes.py` — `/coach/session` routes and SSE response helpers.
- `src/utils/ai_chat_session.py` — canonical weekly coaching state machine.
- `src/utils/ai_coach_engine.py`, `src/utils/ai_prompts.py`, `src/utils/coach_tools.py` — existing coaching engine, prompts and tools.
- `src/storage/database.py` — SQLite persistence.
- `src/storage/schema_migrations.py` — ordered, transactional schema migrations (currently through migration 16).
- `requirements.txt` — already includes `python-multipart`, `google-genai` and existing Claude/Gemini SDKs.
- `frontend/package.json` — React app dependencies; no voice-specific package currently present.

Existing coaching phase sequence:
`ANALYSIS → CLARIFYING → GENERATING → REVIEWING → SAVED`.

Existing endpoints:
- `GET /coach/session?week_start=...&model=...`
- `POST /coach/session/begin`
- `POST /coach/session/message`
- `POST /coach/session/generate`
- `POST /coach/session/edit`
- `POST /coach/session/save`
- `GET /coach/session/save` (save status)

Streaming uses SSE events `text`, `status`, `done`, and `error`. Preserve compatibility with the current frontend and event contract unless there is a compelling migration reason.

Important reliability issues to address before adding live audio:
- `coach_routes.py` currently caches session objects in a process-local `_sessions` dictionary.
- Session state is persisted at the end of the SSE generator, so a disconnected client or process restart can lose an in-flight turn.
- The in-memory session cache is keyed by week, with model changes replacing the cached object.
- There is no visible turn idempotency or per-session turn serialization in the current route layer.
- Verify the application's actual authentication/authorization middleware before adding voice routes. Do not assume that a route is protected merely because it is in the coach router.

Do not create a second weekly coaching conversation or a second plan store.

## 3. Target architecture

```text
React Weekly Coaching
  ├── Existing text chat
  ├── Hybrid voice controls
  │     ├── MediaRecorder
  │     ├── Transcript review/edit
  │     └── Browser SpeechSynthesis
  └── Immersive voice screen
        └── WebRTC audio + captions
              │
              ▼
FastAPI coaching API
  ├── Shared coaching-turn service (canonical)
  │     ├── Resolve athlete/week/model/phase server-side
  │     ├── Idempotency + per-session serialization
  │     ├── Existing AIChatSession / AICoachEngine
  │     └── Persist canonical messages and plan
  ├── Transcription provider adapter
  ├── Live voice session controller
  │     ├── Create provider interaction and short-lived token
  │     ├── Associate provider interaction with canonical coach session
  │     ├── Validate/execute backend coach-turn tool calls
  │     └── Track usage and lifecycle
  └── SQLite
        ├── Existing coach_chat_sessions (canonical conversation)
        ├── Turn idempotency / metadata
        └── coach_voice_sessions (transport/session metadata only)
```

The live browser connection carries audio and provider events. The server remains responsible for authentication, provider credentials, session association, business rules, existing coach execution, persistence, usage accounting and plan actions.

## 4. Core backend design: one shared coaching-turn service

Before integrating either voice path, extract the routing currently spread across `coach_routes.py` into a reusable service. Suggested module:

`src/services/coaching_turn_service.py`

Suggested conceptual API:

```python
process_coaching_turn(
    *,
    week_start: str,
    model: str,
    turn_id: str,
    message: str,
    input_mode: Literal["text", "hybrid_voice", "live_voice"],
) -> CoachingTurnResult
```

Requirements:
- Normalize week start to Monday on the server.
- Resolve model against the existing allowlist.
- Load the canonical `AIChatSession` and its existing context.
- Determine phase from persisted session state, never from a client-supplied phase.
- Route to the existing chat behavior during analysis/clarification; route to the existing surgical-edit behavior during review, matching current semantics.
- Keep plan generation and save as separate explicit operations. A voice interaction must not silently trigger plan save.
- Return canonical assistant text, phase, plan availability and existing coach cost metadata.
- Preserve model-selection behavior.
- Keep all existing tools and their authorization server-side.

### Durability, idempotency and concurrency

Implement before enabling voice:
- Persist the athlete's accepted turn before starting the potentially long model call.
- Assign a client-generated UUID `turn_id`; enforce uniqueness per canonical session.
- Track turn state such as `received`, `processing`, `completed`, `failed`; retries with the same id must not append or execute a duplicate turn.
- Serialize turns for the same canonical weekly session. Reject or queue a second concurrent turn deterministically.
- Persist the completed assistant response and updated phase/plan before reporting success to the client.
- Ensure disconnecting SSE or WebRTC does not cancel persistence or silently discard a completed model response.
- On reconnect, reload canonical history and show any pending/failed turn status.
- Avoid holding a global lock during network/model calls. Use a per-session lock or durable claim/lease design.
- Add tests for retries, duplicate delivery, concurrent turns, disconnects and process restart recovery.

A full durable job queue is not required for the first release. Keep the design small, but make state transitions explicit and recoverable.

## 5. API contract

Keep existing routes working. Add the following routes after the shared service exists.

### 5.1 Hybrid transcription

`POST /coach/session/transcribe`

Multipart request:
- `week_start`
- `model` (validate against current weekly model allowlist; needed for domain vocabulary/context only)
- `audio` (file)
- optional `language`

Response:
```json
{
  "transcript": "athlete's recognized words",
  "duration_seconds": 18.4,
  "provider": "google",
  "usage": { "input_tokens": 460, "output_tokens": 54, "cost_usd": 0.001 },
  "status": "ready"
}
```

This endpoint only transcribes. It must **not** submit the transcript to the coach. The athlete reviews/corrects and explicitly presses Send. Use a transcription provider adapter so the endpoint does not import provider-specific code directly.

Upload controls:
- allowlist MIME/container formats actually supported by the chosen transcription endpoint;
- enforce a conservative maximum byte size and duration;
- validate audio is non-empty and decodable;
- apply per-user/IP rate limits consistent with the app's auth model;
- do not persist raw audio by default;
- never log audio bytes or secrets;
- return useful, non-sensitive errors for unsupported format, empty audio, timeout and provider failure.

Transcription provider: Google `gemini-transcribe-1` with the existing Gemini key ([model page](https://ai.google.dev/gemini-api/docs/models/gemini-transcribe-1), about $0.0032 per minute as of 2026-12-27). Pass cycling terms and the week's workout names as its custom vocabulary. Verify the model and SDK support at implementation time. The repository already includes `python-multipart` and `google-genai` (raise the version floor if needed, and pin it).

### 5.2 Create immersive voice session

`POST /coach/voice/session`

JSON request:
```json
{
  "week_start": "YYYY-MM-DD",
  "model": "CLAUDE_OPUS"
}
```

Server behavior:
- Authenticate and authorize the athlete.
- Resolve the canonical weekly coach session and selected coach model.
- Create a provider interaction using server credentials and the current Google Live Interactions API.
- Use `store: false` where required by the API.
- Mint a short-lived, narrowly scoped browser credential/token using the documented provider mechanism.
- Store the provider interaction/session ID against the canonical week/session.
- Return only the ephemeral client credential, transport configuration and internal voice session ID. Never return the permanent Google API key.

Response shape (illustrative; align to the current Google SDK/API):
```json
{
  "voice_session_id": "opaque-internal-id",
  "provider": "google_gemini_live",
  "model": "gemini-live-1",
  "client_token": "short-lived-token",
  "expires_at": "ISO-8601",
  "transport": "webrtc"
}
```

### 5.3 End/status

- `POST /coach/voice/session/end` — mark session ended, stop provider session where supported, record final usage and duration.
- `GET /coach/voice/session/status?voice_session_id=...` — return authorized lifecycle/status and usage summary. Do not expose provider credentials or internal provider payloads.

A browser disconnect must not be assumed to mean the athlete intentionally ended the session. Mark it disconnected and allow the client to attempt documented session resumption/reconnection when available. Provide an explicit End button.

### 5.4 Existing coaching routes

Refactor existing message/edit routes to use the shared turn service without changing their public response contract. Add `turn_id` and `input_mode` as optional-compatible request fields during rollout, then require them for newly created turns once the frontend is updated.

## 6. Gemini Live integration rules

Use Google's current **Live Interactions API** for the proof of concept, rather than implementing against a legacy protocol by default. Initial model candidate: `gemini-live-1`. Verify model availability, current SDK methods, transport, ephemeral-token flow, session resumption, billing and regional requirements against the official docs before coding; API surfaces evolve quickly.

Official starting points:
- Live API overview: https://docs.cloud.google.com/gemini/platform/models/live-api
- Session lifecycle: https://docs.cloud.google.com/gemini/platform/models/live-api/start-manage-session
- Google's official WebRTC/ephemeral-token examples: https://github.com/google-gemini/gemini-live-api-examples
- Current model pricing: https://cloud.google.com/model-garden/pricing

### Authority boundary

The Live model is an audio interaction surface only:
- Configure it to call a backend tool such as `submit_coaching_turn` for every substantive athlete request.
- The backend validates the voice session, canonical week, model and user ownership, then invokes `process_coaching_turn()`.
- The tool result contains the exact canonical assistant answer and relevant safe metadata.
- Instruct the live model to speak the returned answer faithfully and not add independent training advice.
- Do not expose direct database, plan-write, Zwift-file or arbitrary application tools to the live model.
- Never allow the live model to call the plan-save operation.
- Prefer sending canonical answer text back as a discrete text/tool result for audio rendering.
- Capture both user and assistant transcripts where supported. Compare the spoken output transcript with the canonical answer where feasible. If it diverges materially, show the canonical text and do not claim the voice output is authoritative.
- If tool execution fails or the coach is unavailable, the voice agent should say it cannot reach the coach and offer retry; it must not improvise a training recommendation.

The app's server, not the browser, validates tool calls. Deduplicate provider event IDs and tool-call IDs because realtime systems may replay events.

### Transport/session behavior

- Prefer WebRTC for browser audio if supported by the selected Live Interactions API and SDK.
- Browser receives only short-lived credentials.
- Server creates/authorizes the interaction and binds it to an internal voice session.
- Handle barge-in: stop current playback immediately. Do not cancel a coaching operation or plan mutation merely because playback was interrupted.
- Keep voice connection state independent from coaching phase.
- Handle provider reconnect/resume and connection lifetime limits explicitly.
- On reconnect, reload canonical coach history; do not trust provider conversation history as the sole source of truth.
- Explicitly end the provider session and stop microphone capture when the athlete exits.
- Show a visible mic state and clear recording/connection indicator.

## 7. Hybrid voice UX

Add voice controls to the existing weekly coaching chat without changing the weekly workflow.

Suggested components (adapt to existing component conventions; avoid unnecessary component proliferation):
- `frontend/src/components/coaching/VoiceInputButton.jsx`
- `frontend/src/components/coaching/TranscriptReview.jsx`
- `frontend/src/components/coaching/VoiceModeToggle.jsx`
- optional `CoachNarration` component or hook.

Suggested hooks/services:
- `frontend/src/hooks/useAudioRecorder.js`
- `frontend/src/hooks/useCoachNarration.js`
- `frontend/src/api/voiceAPI.js` or extend the existing API client.

Hybrid state sequence:
`IDLE → RECORDING → TRANSCRIBING → TRANSCRIPT_REVIEW → SUBMITTING → RESPONSE`.

UX requirements:
- Request microphone permission only after an explicit user action.
- Display recording duration and a clear Stop/Cancel control.
- Allow the athlete to edit the transcript before sending.
- Transcribe does not automatically submit.
- Reuse the current text input send behavior and the canonical shared backend turn service.
- Narrate only assistant-authored answer text, not SSE status events, raw JSON, tool traces or internal diagnostics.
- Provide mute/stop narration controls. Respect browser autoplay restrictions.
- Use browser `SpeechSynthesis` as an optional MVP fallback. Voice availability and quality vary by browser/device; do not imply a uniform voice.
- If speech synthesis is unavailable, text chat remains fully functional.

## 8. Immersive voice UX

Create a dedicated voice screen/modal that uses the same weekly coach session and current model selection.

Suggested UI pieces:
- `VoiceConversation`
- `VoiceControls` (mute, end, reconnect)
- `VoiceCaptions` (user and coach captions)
- `VoiceConnectionStatus`
- optional waveform/level indicator

State machine:
`DISCONNECTED → CONNECTING → LISTENING → PROCESSING → SPEAKING → LISTENING`, with explicit `MUTED`, `INTERRUPTED`, `RECONNECTING` and `ERROR` states.

Requirements:
- Show captions/transcripts for both sides.
- Make mute and end-session controls prominent.
- Support user interruption without corrupting the canonical turn.
- Distinguish “stop speaking” from “cancel coach request”.
- Do not permit another substantive turn until the prior turn has completed or been explicitly cancelled under a defined backend cancellation policy.
- On exit, preserve the canonical transcript in the existing coaching history.
- Switching between chat, hybrid voice and live voice must never fork conversation history.
- Keep plan review/edit/save behavior unchanged.

## 9. Data model and migrations

Do not create a separate coaching conversation or plan table.

Use existing `coach_chat_sessions` as canonical conversation storage. Inspect its current schema and serialization before changing it. Prefer backward-compatible message metadata inside the existing JSON message structure where possible:
- `turn_id`
- `input_mode` (`text`, `hybrid_voice`, `live_voice`)
- `transcript_status` where relevant
- `created_at`
- optional provider event correlation ID (opaque, non-secret)

Add a new migration (currently next is migration 17) for a lightweight `coach_voice_sessions` table, only if required by the chosen implementation. Suggested fields:
- internal ID (UUID/text primary key)
- canonical `week_start`
- coach model
- provider and provider model
- provider interaction/session ID (unique, never a credential)
- lifecycle status
- started/ended/disconnected timestamps
- input/output usage counters or provider usage JSON
- estimated cost and pricing version
- created/updated timestamps

Add indexes for canonical week, provider session ID and status as appropriate. Never store ephemeral credentials, permanent API keys, raw audio, or full unfiltered provider payloads.

Use the repository's ordered migration pattern in `schema_migrations.py`; do not edit already-applied migrations. Test both a fresh DB and an existing DB at migration 16.

## 10. Security, privacy and abuse controls

Before implementing routes, inspect the app's auth middleware and deployment topology. Apply the same identity/ownership guarantees to all new routes.

- Permanent Google keys stay server-side in environment/secret management.
- Use a paid-tier Gemini key: Google states that free-tier data is used to improve its products and paid-tier data is not.
- Only short-lived, scoped browser credentials may leave the server.
- Verify the authenticated user owns/has access to the canonical coaching session and week.
- Validate model names against allowlists; never trust a browser-supplied phase, provider session ID or owner ID.
- Bind each provider interaction to one internal user/session/week. Reject cross-session tool calls.
- Validate upload format, bytes, duration, and request rate.
- Do not persist raw audio by default. Retain transcripts as part of canonical coaching history under the app's existing data-retention policy.
- Do not log raw audio, API keys, ephemeral tokens, authorization headers or unnecessary personal content.
- Make it clear that microphone audio is transmitted to the selected third-party speech provider and that the coach response is AI-generated.
- Provide explicit microphone controls and end-session behavior.
- Add inactivity/session-duration limits and per-user usage limits. A muted connection may still incur provider charges; end the session when finished.
- Sanitize errors returned to the browser. Record provider request IDs and diagnostic metadata without secrets.
- Review applicable provider data-use, retention and regional-processing terms before production rollout.

## 11. Dependencies

Current repo already includes:
- `python-multipart`
- `google-genai` Python SDK (version floor may need updating for current Live features)
- Anthropic and Google model SDKs.

Potential additions:
- Current supported Google Gen AI SDK version for server-created Live interactions/token flow.
- Browser-side `@google/genai` only if the selected official WebRTC example/SDK requires it. Prefer browser-native WebRTC plus a thin adapter if that is the current supported integration.

Do not add a large audio-processing framework unless a concrete browser/provider compatibility issue requires it. Do not add ElevenLabs, Deepgram or Cartesia to the initial dependency set.

## 12. Cost model and controls

Use provider token usage, not connected wall-clock time alone, wherever the selected API bills by tokens. Record input audio tokens, output audio tokens, text/reasoning tokens and any session-time meter separately. Include the provider pricing version/date in cost estimates because prices and model identifiers change.

For the current Gemini Live 1 pricing model, Google documents audio input at $3 per million tokens and audio output at $12 per million tokens; its Live API audio conversion is approximately 25 tokens/second. Google lists that as about $0.005 per minute of athlete audio and $0.018 per minute of generated coach audio, before text/reasoning tokens and any context/reprocessing effects. Confirm the exact meter for the selected Live API/model before launch.

Illustrative baseline (15 minutes total session/week, half athlete audio and half coach audio, 4.33 weeks/month):
- Athlete audio: 32.5 minutes/month × $0.005 ≈ $0.16.
- Coach audio: 32.5 minutes/month × $0.018 ≈ $0.59.
- Approximate audio subtotal: **$0.75/month**.
This is a planning estimate, not a guaranteed invoice. It excludes the existing Claude/Gemini coaching calls, transcription, text/reasoning tokens, taxes and any session-level meter. Recalculate from actual provider usage events before enabling the feature for multiple users.

Cost-control requirements:
- configurable maximum live-session duration;
- inactivity timeout that ends rather than merely mutes the provider session;
- per-user daily/monthly audio budget and soft/hard limits;
- usage counters per session and per user;
- estimated cost shown in internal diagnostics;
- provider kill switch and fallback to hybrid voice/text;
- alert on unexpected spend or usage spikes.

The hybrid path should be the economical default: one short transcription call plus browser speech synthesis. The immersive mode is opt-in.

### 12.1 Usage and cost shown in the chat

Required by the athlete. It covers text chat too, so build it in Phase 0.

**Signed off 2026-12-27:** show totals only, no per-reply figures.

- On the coaching page: estimated cost of the selected week's coaching and of the current month, with token counts on hover.
- The totals cover recap chat, plan generation and save, and "Ask coach". Workout analyses are not included.
- Voice turns add transcription and live audio usage to the same totals.
- Usage is stored per turn in `coach_turns`, so totals survive reloads and API restarts.
- Include every model call made for the turn (tool rounds, retries, continuations) and cached-token pricing.
- If a model's price is unknown, say so; never show $0.00 for it. Gemini is priced by the model that served the request
  (`GEMINI_PRICES` in `ai_coach_config.py`); add new models there.

**Phase 0 as built:** the shared turn service is `src/utils/coaching_turns.py`, turns are in `coach_turns` (migration 17),
and the chat page offers Retry for a turn that failed.

## 13. Observability

Record structured metrics/events:
- transcription duration, file size, provider, latency and failure category;
- coaching turn ID, input mode, selected coach model, latency and result state;
- live session ID, provider/model, connect/reconnect/disconnect reason;
- input/output audio usage and estimated cost;
- first-audio latency and total response latency;
- barge-in/interruption counts;
- duplicate/replayed provider events and tool calls;
- user-initiated session ends and inactivity timeouts.

Never include raw audio or credentials in telemetry. Correlate logs using internal opaque IDs.

## 14. Testing and acceptance criteria

### Backend tests
- Shared service routes analysis/clarification turns and review edits correctly.
- Client cannot choose phase or bypass the model allowlist.
- Duplicate `turn_id` does not append or execute twice.
- Concurrent turns are serialized or deterministically rejected.
- Persisted user turn survives model failure/restart and can be retried.
- Completed response is persisted before success is reported.
- Provider tool calls are authenticated, session-bound and deduplicated.
- Voice tool cannot save a plan.
- Migration 17 works on fresh and existing version-16 databases.
- Upload size/type/duration and rate limits are enforced.

### Hybrid frontend/integration tests
- Microphone permission is requested only after user action.
- Record, stop, cancel, transcribe, edit transcript, send.
- Transcript is not auto-submitted.
- Correct existing coach model and phase behavior is preserved.
- Narration reads only assistant answer text.
- Mute/stop and browser-without-SpeechSynthesis fallback work.
- Refresh/reopen reloads canonical conversation.

### Live voice tests
- Create/end session; permanent key never appears in browser/network payloads.
- User speech invokes the backend coaching tool and not independent coaching.
- Backend canonical answer is the source of the spoken response.
- Captions and history match canonical messages.
- Barge-in stops audio but does not duplicate/cancel a backend turn.
- Provider event replay does not duplicate turns.
- Disconnect/reconnect/session resumption restores the canonical conversation.
- Provider failure falls back to text/hybrid voice without fabricating advice.
- Usage accounting matches provider usage events.
- Explicit End stops mic and provider billing/session.

### End-to-end cross-mode test
`text chat → hybrid voice → live voice → text chat → generate → review/edit → explicit save`.

There must be one conversation, one phase state machine and one plan throughout.

## 15. Phased delivery plan

### Phase 0 — Backend foundation (do first)
1. Inspect current `coach_chat_sessions` schema, auth middleware and all current weekly coach callers.
2. Extract shared coaching-turn service without changing user-visible behavior.
3. Add turn IDs, durable turn status, idempotency and per-session serialization.
4. Persist accepted user messages before model execution and persist assistant result before reporting completion.
5. Add focused backend tests and run the existing suite.
6. Store and show per-turn tokens and cost (§12.1).

**Exit:** current text chat still behaves identically apart from the usage display; retries/disconnects cannot silently duplicate or lose turns.

### Phase 1 — Hybrid voice input
1. Add transcription adapter and Google `gemini-transcribe-1` implementation.
2. Add guarded multipart transcription route.
3. Add recorder and transcript review UI.
4. Send the athlete-confirmed transcript through the shared coaching-turn service.
5. Add tests for uploads, transcription errors and end-to-end turn behavior.

**Exit:** an athlete can dictate, correct, send and see the normal canonical coach response.

**Built (signed off 2026-12-29):**
- Mic in the weekly chat and in "Ask coach", which is now also on the Today page. The athlete checks the words before sending.
  Spoken replies stay in Phase 2.
- `src/utils/transcription.py` uses **verbatim** mode. Smart mode obeys spoken editing commands: "make next week easier and put
  it in a numbered list" came back without the second half.
- Limits: 3 minutes in the app, 8 MB and 30 recordings per 10 minutes on the server (duration isn't decoded server-side).
  Audio isn't stored here or by the provider (`store=False`). Cost counts toward the week and month totals.
- The microphone needs HTTPS; see the runbook.

### Phase 2 — Hybrid voice output
1. Add browser SpeechSynthesis narration for canonical assistant answer text.
2. Add voice selection where sensible, mute/stop and fallback behavior.
3. Validate on target desktop/mobile browsers.

**Built (signed off 2026-12-29):** replies to a dictated message are read aloud automatically (unless the app is muted);
other replies have a Listen button. A picker with preview offers the device's English voices. `frontend/src/lib/speech.js`
rewrites training shorthand for speech ("5x4min @ 350W" is read "5 by 4 minutes at 350 watts"); extend it when something
sounds wrong. Recording stops playback.

**Wanted next (athlete feedback, 2026-12-29):** device voices sound robotic, and replies are read word for word when they
shouldn't be. A later enhancement should use a more natural voice and speak a conversational version of the reply (no lists,
headings or number runs), with the full text on screen.

**Exit:** optional spoken response with no new per-minute TTS provider dependency.

### Phase 3 — Gemini Live proof of concept
1. Verify current Live Interactions API model, SDK, WebRTC transport, token minting, billing and session-resumption details.
2. Build an isolated prototype route and small test UI, behind a feature flag.
3. Require backend tool handoff for substantive turns.
4. Measure latency, transcription quality, interruptions, transcript fidelity and actual provider usage.
5. Do not enable for general use until authority, security and billing tests pass.

**Exit:** repeatable proof that Live audio can call the existing coach and speak its canonical answer at acceptable cost/latency.

### Phase 4 — Production immersive voice
1. Add `coach_voice_sessions` migration and lifecycle endpoints if not already present.
2. Build dedicated voice screen, captions, mute/end/reconnect controls.
3. Add provider session resumption and usage tracking.
4. Add per-user budgets, timeouts and kill switch.
5. Complete security/privacy and cross-mode regression tests.

**Exit:** live voice is a safe optional interface to the same coach conversation.

### Phase 5 — Hardening and rollout
1. Feature-flag rollout to a small cohort.
2. Compare estimated vs actual spend and voice quality.
3. Tune session limits and provider configuration.
4. Expand only after reliability and cost targets are met.

Indicative engineering effort from the initial assessment was approximately 8–14 developer days for the full implementation, excluding provider approval/account setup and unexpected compatibility work. Re-estimate after Phase 0 reveals the exact persistence/auth constraints.

## 16. Implementation guardrails for the IDE agent

- Read this plan and inspect the current code before editing.
- Implement Phase 0 only unless explicitly asked to continue to the next phase.
- Do not rewrite the coach, prompts, AI provider selection or plan schema.
- Do not introduce a second conversation/session history.
- Do not add a new frontend state machine that duplicates the backend phase state.
- Do not expose permanent provider credentials to the browser.
- Do not allow the live model to generate or save training plans independently.
- Keep changes small, tested and compatible with existing endpoints.
- Add/update tests alongside each change.
- Run relevant Python tests and frontend tests/build; report exact commands and results.
- If repository behavior contradicts this plan, stop and document the discrepancy rather than guessing.
- Update this document when implementation decisions materially change.

## 17. Definition of done

The work is complete only when:
- both voice modes share the existing weekly coaching conversation;
- Claude/Gemini remains authoritative for coaching and plan edits;
- plan generation/review/save semantics are unchanged;
- hybrid transcription is review-before-send;
- live voice uses server-authorized backend tool handoff;
- no raw audio or permanent credentials are persisted/exposed;
- usage and cost are measurable and bounded;
- cross-mode, reconnect, idempotency, security and regression tests pass.
