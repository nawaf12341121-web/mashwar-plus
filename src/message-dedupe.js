export function buildRecentExactMessageTripsPath(messageText, windowStart) {
  return "trips?message_text=eq." + encodeURIComponent(String(messageText ?? "")) +
    "&created_at=gte." + encodeURIComponent(String(windowStart)) +
    "&select=id,created_at&order=created_at.asc,id.asc&limit=100";
}

export function findFirstExactMessageTrip(rows) {
  if (!Array.isArray(rows)) return null;
  return rows
    .filter(row => row && row.id !== null && row.id !== undefined && row.created_at)
    .slice()
    .sort((a, b) => {
      const aTime = Date.parse(a.created_at);
      const bTime = Date.parse(b.created_at);
      const safeA = Number.isFinite(aTime) ? aTime : 0;
      const safeB = Number.isFinite(bTime) ? bTime : 0;
      return safeA - safeB || String(a.id).localeCompare(String(b.id));
    })[0] || null;
}

export function isDuplicateExactMessageTrip(currentTripId, rows) {
  const first = findFirstExactMessageTrip(rows);
  return Boolean(first && String(first.id) !== String(currentTripId));
}
