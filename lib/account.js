// Checks who is calling and counts their daily Claude requests.
// No service account is needed: the count is written as the caller, and
// firestore.rules only lets it go up by one.
import { readFileSync } from 'node:fs';
import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose';

const emulated = !process.env.VERCEL && !!process.env.FIREBASE_AUTH_EMULATOR_HOST;
const config = JSON.parse(readFileSync(new URL('../firebase-config.json', import.meta.url), 'utf8'));
const projectId = emulated ? 'demo-cambridge' : config.projectId;
const keys = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
);

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function requireUser(req) {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
  const denied = () => new HttpError(401, 'signed_out', 'Sign in again to use this.');
  if (!token) throw denied();
  try {
    // The Auth emulator issues unsigned tokens, so they can only be decoded.
    const claims = emulated
      ? decodeJwt(token)
      : (await jwtVerify(token, keys, {
          algorithms: ['RS256'],
          audience: projectId,
          issuer: `https://securetoken.google.com/${projectId}`,
        })).payload;
    if (!claims.sub) throw denied();
    return { uid: claims.sub, token };
  } catch {
    throw denied();
  }
}

const DAILY_LIMIT = Number(process.env.DAILY_LIMIT) || 25;

export async function countRequest({ uid, token }) {
  const host = emulated ? `http://${process.env.FIRESTORE_EMULATOR_HOST}` : 'https://firestore.googleapis.com';
  const day = new Date().toISOString().slice(0, 10);
  const url = `${host}/v1/projects/${projectId}/databases/(default)/documents/usage/${uid}_${day}`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  // firestore.rules refuses anything but the next number up, so when two requests
  // collide one is refused here and reads the new count on its next try.
  for (let attempt = 0; attempt < 4; attempt++) {
    const seen = await fetch(url, { headers });
    if (!seen.ok && seen.status !== 404) break;
    const doc = seen.ok ? await seen.json() : null;
    const used = Number(doc?.fields?.n?.integerValue || 0);
    if (used >= DAILY_LIMIT) {
      throw new HttpError(429, 'daily_limit', `You have used all ${DAILY_LIMIT} Claude requests for today. They reset at midnight UTC.`);
    }
    const saved = await fetch(url, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ fields: { n: { integerValue: String(used + 1) } } }),
    });
    if (saved.ok) return;
  }
  // Without a count there is no spending cap, so refuse instead of letting it through.
  throw new HttpError(503, 'count_failed', 'Could not check your daily limit. Try again in a moment.');
}
