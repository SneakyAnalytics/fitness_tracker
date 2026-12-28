// Helpers for coaching chat turns and their cost.
import { format, parseISO } from "date-fns";

// crypto.randomUUID only exists on HTTPS or localhost, and the app is also used over plain HTTP.
export function newTurnId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

// The request that re-runs an unfinished turn (the server keeps what was typed).
export function retryRequest(turn) {
  const extra = { message: { message: turn.input }, edit: { feedback: turn.input } }[turn.kind] || {};
  return [`/coach/session/${turn.kind}`, extra];
}

function dollars({ cost_usd: cost, unpriced_tokens: unpriced }) {
  const amount = cost > 0 && cost < 0.01 ? "<$0.01" : `$${cost.toFixed(2)}`;
  return unpriced ? `${amount} + unpriced` : amount;
}

export function usageSummary(usage, weekStart) {
  if (!usage) return null;
  const { week, month } = usage;
  return {
    week: `Week of ${format(parseISO(weekStart), "MMM d")}: ${dollars(week)}`,
    month: `${format(parseISO(`${month.month}-01`), "MMMM")}: ${dollars(month)}`,
    title: `Estimated coaching cost. ${week.tokens.toLocaleString()} tokens this week, `
      + `${month.tokens.toLocaleString()} this month.`,
  };
}
