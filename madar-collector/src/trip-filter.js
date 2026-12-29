export function validateMessageForAI(messageText, maxChars = 10_000) {
  const text = typeof messageText === "string" ? messageText : "";
  if (!text.trim()) return { accepted: false, reason: "empty" };
  if (text.length > maxChars) return { accepted: false, reason: "too_long" };
  // Explicit standing exclusion: any message containing this term stays out.
  if (text.includes("فزعة")) return { accepted: false, reason: "excluded_fazaa" };
  // No semantic keyword filtering here. The AI makes the relevance decision.
  return { accepted: true, reason: "send_to_ai" };
}
