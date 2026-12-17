import { argon2, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { get, run } from './database.mjs';

const derive = promisify(argon2);
const settings = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };
const dummyHash = '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const cookie = 'vector_session';

export async function hashPassword(password) {
  const nonce = randomBytes(16);
  const tag = await derive('argon2id', { ...settings, message: password, nonce });
  return '$argon2id$v=19$m=19456,t=2,p=1$' + nonce.toString('base64url') + '$' + tag.toString('base64url');
}

export async function verifyPassword(password, hash = dummyHash) {
  const [, algorithm, version, costs, salt, digest] = hash.split('$');
  if (algorithm !== 'argon2id' || version !== 'v=19' || costs !== 'm=19456,t=2,p=1' || !salt || !digest) {
    return false;
  }
  const expected = Buffer.from(digest, 'base64url');
  const nonce = Buffer.from(salt, 'base64url');
  if (expected.length !== settings.tagLength || nonce.length !== 16) return false;
  const tag = await derive('argon2id', { ...settings, message: password, nonce });
  return timingSafeEqual(tag, expected);
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function readSession(request) {
  const token = request.headers.cookie?.match(/(?:^|;\s*)vector_session=([\w-]{43})(?:;|$)/)?.[1];
  if (!token) return null;
  return get(`
    SELECT u.id, u.name, u.email, u.role, u.created_at, u.last_login,
           s.id AS session_id, s.search_history, s.last_viewed
    FROM user_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.session_token = ? AND s.expires_at > ?
  `, tokenHash(token), Date.now()) ?? null;
}

export function createSession(request, userId, remember) {
  const token = randomBytes(32).toString('base64url');
  const age = remember ? 7 * 86400 : 12 * 3600;
  const now = Date.now();
  run('DELETE FROM user_sessions WHERE expires_at <= ?', now);
  run(`
    INSERT INTO user_sessions (user_id, session_token, ip_address, user_agent, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `, userId, tokenHash(token), request.socket.remoteAddress ?? '', (request.headers['user-agent'] ?? '').slice(0, 512), now + age * 1000);
  return sessionCookie(token, remember ? age : null);
}

export function sessionCookie(token = '', age = 0) {
  const expiration = age === null ? '' : '; Max-Age=' + age;
  return `${cookie}=${token}; Path=/; HttpOnly; SameSite=Lax${expiration}`;
}

export function audit(userId, action, page) {
  run('INSERT INTO user_actions (user_id, action, page) VALUES (?, ?, ?)', userId, action, page);
}
