// HMAC-SHA256 request signing shared by both directions of the n8n integration.
//   X-LendLoop-Timestamp: unix seconds
//   X-LendLoop-Signature: sha256=<hex of HMAC(secret, `${timestamp}.${rawBody}`)>
// The timestamp bounds replay to a five minute window; write-backs are idempotent on top.
const encoder = new TextEncoder();
export const TOLERANCE_SECONDS = 300;

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signatureHeaders(secret: string, body: string, nowMs = Date.now()) {
  const timestamp = Math.floor(nowMs / 1000).toString();
  const signature = await hmacHex(secret, `${timestamp}.${body}`);
  return {
    "Content-Type": "application/json",
    "X-LendLoop-Timestamp": timestamp,
    "X-LendLoop-Signature": `sha256=${signature}`,
  };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifySignature(
  secret: string | undefined,
  timestamp: string | null,
  signature: string | null,
  body: string,
  nowMs = Date.now(),
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!secret) return { ok: false, reason: "signing secret not configured" };
  if (!timestamp || !signature) return { ok: false, reason: "missing signature headers" };
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowMs / 1000 - ts) > TOLERANCE_SECONDS) {
    return { ok: false, reason: "stale or invalid timestamp" };
  }
  const expected = `sha256=${await hmacHex(secret, `${timestamp}.${body}`)}`;
  return constantTimeEqual(expected, signature) ? { ok: true } : { ok: false, reason: "bad signature" };
}
