"""Speech to text for voice input. Only this module knows which provider is used."""
from __future__ import annotations

import base64
from typing import Any, Dict, List, Optional

from src.utils.ai_coach_config import AICoachConfig, gemini_cost

MODEL = "gemini-transcribe-1"
PROVIDER = "google"
# About 3 minutes (the app's recording limit) from any phone, with room to spare.
MAX_BYTES = 8 * 1024 * 1024

# What browsers record -> the type the provider accepts.
AUDIO_TYPES = {
    "audio/webm": "audio/webm",   # Chrome, Firefox, Android
    "audio/mp4": "audio/m4a",     # Safari, iPhone
    "audio/x-m4a": "audio/m4a",
    "audio/m4a": "audio/m4a",
    "audio/aac": "audio/aac",
    "audio/ogg": "audio/ogg",
    "audio/wav": "audio/wav",
    "audio/mpeg": "audio/mp3",
}

# Training words a general recogniser tends to get wrong.
VOCABULARY = ["VO2max", "FTP", "TSS", "RPE", "sweet spot", "over-unders", "threshold", "Zone 2", "tempo",
              "cadence", "watts", "deload", "Zwift", "TrainingPeaks"]


class TranscriptionError(Exception):
    pass


def audio_type(content_type: Optional[str]) -> Optional[str]:
    """The provider's name for an uploaded content type, or None if unsupported."""
    return AUDIO_TYPES.get((content_type or "").split(";")[0].strip().lower())


def transcribe(audio: bytes, mime_type: str, terms: List[str]) -> Dict[str, Any]:
    """Return {"text": ..., "call": usage of the model call}."""
    from google import genai

    key = AICoachConfig().gemini_api_key
    if not key:
        raise TranscriptionError("GEMINI_API_KEY is not configured")
    # Keep a reference until the call returns: the SDK closes a client's connections when it
    # is garbage-collected, which failed requests made on a throwaway client.
    client = genai.Client(api_key=key)
    response = client.interactions.create(
        model=MODEL,
        store=False,  # don't keep the recording with the provider
        input=[{"type": "audio", "data": base64.b64encode(audio).decode(), "mime_type": mime_type}],
        # Not "smart": it obeys spoken editing commands, so "make next week easier and put it in
        # a list" loses the second half instead of reaching the coach.
        generation_config={"transcription_config": {
            "mode": "verbatim", "language_codes": ["en-US"],
            "custom_vocabulary": list(dict.fromkeys(VOCABULARY + terms))[:100],
        }},
        timeout=60,
    )
    if response.status != "completed":
        raise TranscriptionError(f"Transcription ended with status {response.status}")
    usage = response.usage
    input_tokens = usage.total_input_tokens or 0
    output_tokens = (usage.total_output_tokens or 0) + (usage.total_thought_tokens or 0)
    return {"text": (response.output_text or "").strip(),
            "call": {"input_tokens": input_tokens, "output_tokens": output_tokens,
                     "cost": gemini_cost(MODEL, input_tokens, output_tokens)}}
