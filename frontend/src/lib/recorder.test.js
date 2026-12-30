import { describe, expect, it } from "vitest";
import { appendTranscript, pickMimeType, recordingForm, recordingProblem } from "./recorder";

describe("voice recording", () => {
  it("records WebM where it can and MP4 on iPhone", () => {
    const supports = (...types) => ({ isTypeSupported: (t) => types.includes(t) });
    expect(pickMimeType(supports("audio/webm;codecs=opus", "audio/mp4"))).toBe("audio/webm;codecs=opus");
    expect(pickMimeType(supports("audio/mp4"))).toBe("audio/mp4");
    expect(pickMimeType(supports())).toBe("");
  });

  it("explains that plain HTTP can't use the microphone", () => {
    expect(recordingProblem({ isSecureContext: false, navigator: {} })).toMatch(/https/);
  });

  it("adds a second recording to what's already typed", () => {
    expect(appendTranscript("", "Legs were heavy.")).toBe("Legs were heavy.");
    expect(appendTranscript("Legs were heavy. ", "Calf is tight.")).toBe("Legs were heavy. Calf is tight.");
  });

  it("names the upload after its format", () => {
    const form = recordingForm("2026-12-28", new Blob(["x"], { type: "audio/mp4" }));
    expect(form.get("week_start")).toBe("2026-12-28");
    expect(form.get("audio").name).toBe("message.m4a");
  });
});
