import { afterEach, describe, expect, it, vi } from "vitest";
import { chunkText, coachVoices, speak, speakingText, stopSpeaking, toSpeakable } from "./speech";

describe("toSpeakable", () => {
  it("drops formatting and reads training shorthand aloud", () => {
    const reply = "## Plan 🔥\n**Key 1:** VO2max 5x4min @ 350W — HR 165-172bpm.\n- Z2 ride ≤205W\n- RDL 105lb ×12";
    expect(toSpeakable(reply)).toBe(
      "Plan. Key 1: V O 2 max 5 by 4 minutes at 350 watts, HR 165 to 172 beats per minute. "
      + "zone 2 ride at most 205 watts. RDL 105 pounds times 12");
  });

  it("keeps dates as dates and reads scores as scores", () => {
    expect(toSpeakable("On 2026-12-28 you scored 10/10 over 2h30.")).toBe("On 2026-12-28 you scored 10 out of 10 over 2 hours 30.");
    expect(toSpeakable("Dec 28 – Jan 3: 10.1h, surge at 1h50, 8/8/8 on 12/24."))
      .toBe("Dec 28 to Jan 3: 10.1 hours, surge at 1 hour 50, 8, 8, 8 on 12/24.");
  });
});

describe("chunkText", () => {
  it("splits long replies at sentences and never exceeds the limit", () => {
    const chunks = chunkText(`${"Hold the power steady here. ".repeat(12)}${"and again ".repeat(30)}`.trim(), 100);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.every((c) => c.length <= 100)).toBe(true);
    expect(chunkText("Weight is 81.4kg today. Good.")).toEqual(["Weight is 81.4kg today. Good."]);
  });
});

describe("coach voices", () => {
  it("offers English voices, natural ones first, without the joke voices", () => {
    const v = (name, lang) => ({ name, lang, voiceURI: name });
    const names = coachVoices([v("Zarvox", "en-US"), v("Daniel", "en-GB"), v("Thomas", "fr-FR"), v("Samantha", "en-US"),
      v("Ava (Premium)", "en-US")]).map((x) => x.name);
    expect(names).toEqual(["Ava (Premium)", "Samantha", "Daniel"]);
  });
});

describe("speaking", () => {
  afterEach(() => vi.unstubAllGlobals());

  function fakeBrowser() {
    const spoken = [];
    class Utterance { constructor(text) { this.text = text; } }
    vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
    vi.stubGlobal("speechSynthesis", { speak: (u) => spoken.push(u), cancel: vi.fn(), getVoices: () => [] });
    return spoken;
  }

  it("reports what is playing until the last piece ends, and stops on request", () => {
    const spoken = fakeBrowser();
    const reply = "Nice work today. ".repeat(20);
    speak(reply);
    expect(spoken.length).toBeGreaterThan(1);
    spoken[0].onend?.();
    expect(speakingText()).toBe(reply);
    spoken[spoken.length - 1].onend();
    expect(speakingText()).toBeNull();

    speak("Again.");
    stopSpeaking();
    expect(speakingText()).toBeNull();
  });
});
