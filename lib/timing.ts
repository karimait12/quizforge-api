/**
 * Constant-time string comparison that works in both the Next.js Edge runtime
 * (middleware) and Node route handlers. Both inputs are hashed to a fixed
 * 32-byte SHA-256 digest first, so the compare loop always runs the same
 * number of iterations and never short-circuits on the first differing byte
 * (nor on differing input lengths).
 */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;

  const encoder = new TextEncoder();
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);

  const bytesA = new Uint8Array(digestA);
  const bytesB = new Uint8Array(digestB);
  if (bytesA.length !== bytesB.length) return false; // always equal for SHA-256

  let difference = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    difference |= bytesA[i] ^ bytesB[i];
  }
  return difference === 0;
}
