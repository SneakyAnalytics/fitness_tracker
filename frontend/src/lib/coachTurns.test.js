import { describe, expect, it, vi } from "vitest";
import { newTurnId, retryRequest, usageSummary } from "./coachTurns";

describe("coaching turns", () => {
  it("makes turn ids without crypto.randomUUID (plain HTTP)", () => {
    vi.spyOn(crypto, "randomUUID").mockImplementation(undefined);
    const ids = new Set([newTurnId(), newTurnId()]);
    expect(ids.size).toBe(2);
    expect([...ids][0]).toMatch(/^[0-9a-f]{32}$/);
  });

  it("retries each kind of turn with what was typed", () => {
    expect(retryRequest({ kind: "message", input: "Sore knee" }))
      .toEqual(["/coach/session/message", { message: "Sore knee" }]);
    expect(retryRequest({ kind: "edit", input: "Move Tuesday" }))
      .toEqual(["/coach/session/edit", { feedback: "Move Tuesday" }]);
    expect(retryRequest({ kind: "generate", input: null })).toEqual(["/coach/session/generate", {}]);
  });

  it("summarises week and month cost, and says when a price is unknown", () => {
    const summary = usageSummary({
      week: { cost_usd: 0.412, tokens: 58210, unpriced_tokens: 0 },
      month: { cost_usd: 2.1, tokens: 301000, unpriced_tokens: 900, month: "2026-12" },
    }, "2026-12-21");
    expect(summary.week).toBe("Week of Dec 21: $0.41");
    expect(summary.month).toBe("December: $2.10 + unpriced");
  });
});
