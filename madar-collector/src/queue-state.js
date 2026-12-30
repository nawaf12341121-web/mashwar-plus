export function buildFailedQueuePatch(lastError, processedAt = new Date().toISOString()) {
  return {
    status: "failed",
    processed_at: processedAt,
    last_error: String(lastError || "Unspecified processing failure").slice(0, 240)
  };
}
