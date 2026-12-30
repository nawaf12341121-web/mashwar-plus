import { createHash } from "node:crypto";

export function exactMessageDigest(text) {
  return createHash("sha256").update(String(text), "utf8").digest("hex");
}

// The database function atomically reserves the exact text globally across all groups.
// A different character produces a different hash and therefore a separate request.
export async function reserveExactMessage(supabase, text) {
  const bodyHash = exactMessageDigest(text);
  const result = await supabase("rpc/reserve_madar_message_dedup", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ p_body_sha256: bodyHash })
  });
  const row = Array.isArray(result) ? result[0] : result;
  return {
    accepted: row?.accepted === true,
    bodyHash,
    reservedAt: row?.reserved_at || null
  };
}

export async function releaseExactMessage(supabase, reservation) {
  if (!reservation?.bodyHash || !reservation?.reservedAt) return;
  await supabase(
    `madar_message_dedup?body_sha256=eq.${reservation.bodyHash}&created_at=eq.${encodeURIComponent(reservation.reservedAt)}`,
    { method: "DELETE", headers: { Prefer: "return=minimal" } }
  );
}

export async function cleanupExpiredExactMessages(supabase) {
  const cutoff = encodeURIComponent(new Date(Date.now() - 5 * 60_000).toISOString());
  await supabase(
    `madar_message_dedup?created_at=lt.${cutoff}`,
    { method: "DELETE", headers: { Prefer: "return=minimal" } }
  );
}
