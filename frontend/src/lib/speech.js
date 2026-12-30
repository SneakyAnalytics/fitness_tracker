// The coach's spoken replies, using the voice built into the browser.

const VOICE_KEY = "coach-voice";
export const PREVIEW_TEXT = "Here's how I'll sound. Five by 4min at 350W, and hold that cadence.";

// Joke and robot voices that ship with Apple devices; no one wants a coach who sings.
const NOVELTY = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Fred|Junior|Ralph|Kathy|Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/;

/** Markdown and training shorthand turned into something worth hearing. */
export function toSpeakable(markdown) {
  return (markdown || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[\s|:-]*-{3,}[\s|:-]*$/gm, " ") // rules and table dividers
    .replace(/^\s{0,3}(#{1,6}|>)\s*/gm, "")
    .replace(/^\s*([-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`#|]/g, " ")
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "")
    .replace(/VO2\s?max/gi, "V O 2 max")
    .replace(/(\d)\s*[x×]\s*(?=\d)/g, "$1 by ")
    .replace(/×/g, " times ")
    .replace(/(?<![\d-])(\d+(?:\.\d+)?)\s*[–—-]\s*(\d+(?:\.\d+)?)(?![\d-])/g, "$1 to $2") // ranges, not dates
    .replace(/(\d)\/10\b/g, "$1 out of 10")
    .replace(/\d+(\/\d+){2,}/g, (reps) => reps.replace(/\//g, ", ")) // "8/8/8" is a list, "12/24" a date
    .replace(/(\d)\s*[–—]\s*(?=(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b)/g, "$1 to ")
    .replace(/\b1\s*h(\d\d)\b/g, "1 hour $1")
    .replace(/(\d)\s*h(\d\d)\b/g, "$1 hours $2")
    .replace(/(\d\.\d+)\s*h\b/g, "$1 hours")
    .replace(/(\d)\s*W\b/g, "$1 watts")
    .replace(/(\d)\s*min\b/g, "$1 minutes")
    .replace(/(\d)s\b(?=\s*(@|at\b|on\b|off\b|hold|rest))/g, "$1 seconds")
    .replace(/(\d)\s*lbs?\b/g, "$1 pounds")
    .replace(/(\d)\s*bpm\b/gi, "$1 beats per minute")
    .replace(/\bZ([1-7])\b/g, "zone $1")
    .replace(/\s*@\s*/g, " at ")
    .replace(/\s*(→|->)\s*/g, " to ")
    .replace(/≤\s*/g, "at most ")
    .replace(/≥\s*/g, "at least ")
    .replace(/~(?=\d)/g, "about ")
    .replace(/\s+\+\s+/g, " plus ")
    .replace(/\+(?=\d)/g, "plus ")
    .replace(/−(?=\d)/g, "minus ")
    .replace(/\s*[–—]\s*/g, ", ")
    .replace(/([.!?:;,])?[ \t]*\n\s*/g, (_, mark) => `${mark || "."} `) // each line is its own sentence
    .replace(/\s+/g, " ")
    .replace(/ ([.,!?:;])/g, "$1")
    .trim();
}

/** Short pieces, because Chrome stops long utterances partway through. */
export function chunkText(text, max = 200) {
  const chunks = [];
  for (let sentence of text.split(/(?<=[.!?])\s+/).filter(Boolean)) {
    while (sentence.length > max) {
      const cut = Math.max(sentence.lastIndexOf(", ", max), sentence.lastIndexOf(" ", max));
      const at = cut > 0 ? cut + 1 : max;
      chunks.push(sentence.slice(0, at).trim());
      sentence = sentence.slice(at).trim();
    }
    const last = chunks[chunks.length - 1];
    if (last && last.length + sentence.length + 1 <= max) chunks[chunks.length - 1] = `${last} ${sentence}`;
    else chunks.push(sentence);
  }
  return chunks;
}

/** English voices worth offering, most natural first. */
export function coachVoices(all) {
  const english = all.filter((v) => v.lang?.toLowerCase().startsWith("en"));
  const pool = english.filter((v) => !NOVELTY.test(v.name));
  const rank = (v) => (/premium|enhanced|natural/i.test(v.name) ? 0 : /google|samantha|siri/i.test(v.name) ? 1 : 2)
    + (v.lang.replace("_", "-") === "en-US" ? 0 : 0.5);
  return (pool.length ? pool : english).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export function canSpeak(win = window) {
  return Boolean(win.speechSynthesis && win.SpeechSynthesisUtterance);
}

export function savedVoice() {
  try {
    return localStorage.getItem(VOICE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveVoice(uri) {
  try {
    localStorage.setItem(VOICE_KEY, uri);
  } catch {
    /* private mode: the choice just won't persist */
  }
}

const listeners = new Set();
let speaking = null; // the text being read, so its button can show Stop
let playback = 0;
let queued = []; // keeps utterances alive; browsers drop events for collected ones

function setSpeaking(value) {
  speaking = value;
  listeners.forEach((l) => l());
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const speakingText = () => speaking;

export function stopSpeaking() {
  playback += 1;
  queued = [];
  if (canSpeak()) window.speechSynthesis.cancel();
  setSpeaking(null);
}

export function speak(text) {
  if (!canSpeak()) return;
  stopSpeaking();
  const parts = chunkText(toSpeakable(text));
  if (!parts.length) return;
  const mine = playback;
  const voices = coachVoices(window.speechSynthesis.getVoices());
  const voice = voices.find((v) => v.voiceURI === savedVoice()) || voices[0];
  const done = () => { if (mine === playback) setSpeaking(null); };
  queued = parts.map((part, i) => {
    const utterance = new window.SpeechSynthesisUtterance(part);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || "en-US";
    if (i === parts.length - 1) utterance.onend = done;
    utterance.onerror = done;
    return utterance;
  });
  setSpeaking(text);
  queued.forEach((u) => window.speechSynthesis.speak(u));
}

// iPhone only lets a page speak later if it has spoken once during a tap.
export function unlockSpeech() {
  if (!canSpeak()) return;
  const silent = new window.SpeechSynthesisUtterance(" ");
  silent.volume = 0;
  window.speechSynthesis.speak(silent);
}
