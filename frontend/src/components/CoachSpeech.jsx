import React, { useEffect, useState, useSyncExternalStore } from "react";
import { Square, Volume2 } from "lucide-react";
import {
  canSpeak, coachVoices, PREVIEW_TEXT, savedVoice, saveVoice, speak, speakingText, stopSpeaking, subscribe,
} from "../lib/speech";
import "./CoachSpeech.css";

/** Reads one of the coach's replies aloud; shows Stop while it does. */
export function ListenButton({ text, label = "Listen" }) {
  const playing = useSyncExternalStore(subscribe, speakingText) === text;
  if (!canSpeak()) return null;
  return (
    <button type="button" className="listen-btn" onClick={() => (playing ? stopSpeaking() : speak(text))}>
      {playing ? <><Square size={13} /> Stop</> : <><Volume2 size={14} /> {label}</>}
    </button>
  );
}

/** Choose the coach's voice from those this device offers. */
export function VoicePicker() {
  const [voices, setVoices] = useState([]);
  const [chosen, setChosen] = useState(savedVoice);

  useEffect(() => {
    if (!canSpeak()) return undefined;
    // Voices often arrive after the page has loaded.
    const load = () => setVoices(coachVoices(window.speechSynthesis.getVoices()));
    load();
    window.speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", load);
  }, []);

  if (!canSpeak() || voices.length === 0) return null;
  const value = voices.some((v) => v.voiceURI === chosen) ? chosen : voices[0].voiceURI;
  return (
    <div className="voice-picker">
      <select className="input" aria-label="Coach voice" value={value}
              onChange={(e) => { saveVoice(e.target.value); setChosen(e.target.value); speak(PREVIEW_TEXT); }}>
        {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
      </select>
      <ListenButton text={PREVIEW_TEXT} label="Preview" />
    </div>
  );
}
