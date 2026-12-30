// Helpers for recording a voice message.

export const MAX_SECONDS = 180;

// Chrome and Firefox record WebM; iPhone Safari records MP4.
const PREFERRED = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"];

export function pickMimeType(Recorder = window.MediaRecorder) {
  return PREFERRED.find((t) => Recorder?.isTypeSupported?.(t)) || "";
}

/** Why recording can't work here, or "" if it can. */
export function recordingProblem(win = window) {
  if (!win.isSecureContext) return "The microphone only works on the app's https:// address.";
  if (!win.navigator.mediaDevices?.getUserMedia || !win.MediaRecorder) return "This browser can't record audio.";
  return "";
}

export function appendTranscript(current, transcript) {
  return current.trim() ? `${current.trimEnd()} ${transcript}` : transcript;
}

export function recordingForm(weekStart, blob) {
  const form = new FormData();
  form.append("week_start", weekStart);
  form.append("audio", blob, blob.type.includes("mp4") ? "message.m4a" : "message.webm");
  return form;
}
