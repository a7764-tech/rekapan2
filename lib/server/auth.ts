import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { execute, first } from "./database";

export type AuthUser = {
  id: number;
  username: string;
  name: string;
  email: string;
};

export function passwordStrength(password: string) {
  let score = 0;
  if (password.length >= 8) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  return score;
}

function derivePassword(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const derived = (await derivePassword(password, salt)).toString("hex");
  return { salt, hash: `${salt}:${derived}` };
}

export async function verifyPassword(password: string, salt: string, storedHash: string) {
  const derived = await derivePassword(password, salt);
  const expected = Buffer.from(storedHash.split(":")[1] || "", "hex");
  return expected.length === derived.length && timingSafeEqual(expected, derived);
}

export async function createSession(userId: number) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  await execute("DELETE FROM sessions WHERE expires_at <= ?", [now]);
  await execute(
    "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    [tokenHash, userId, now + 30 * 24 * 60 * 60 * 1000, now]
  );
  return token;
}

export async function getSessionUser(request: Request): Promise<AuthUser | null> {
  const cookie = request.headers.get("cookie") || "";
  const match = cookie.match(/(?:^|;\s*)rekapan_session=([^;]+)/);
  if (!match) return null;
  const tokenHash = createHash("sha256").update(decodeURIComponent(match[1])).digest("hex");
  const row = await first<AuthUser>(`
    SELECT u.id, u.username, u.name, u.email
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `, [tokenHash, Date.now()]);
  return row || null;
}

export async function deleteSession(request: Request) {
  const cookie = request.headers.get("cookie") || "";
  const match = cookie.match(/(?:^|;\s*)rekapan_session=([^;]+)/);
  if (!match) return;
  const tokenHash = createHash("sha256").update(decodeURIComponent(match[1])).digest("hex");
  await execute("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
}

export async function deleteAllSessions(userId: number) {
  await execute("DELETE FROM sessions WHERE user_id = ?", [userId]);
}

export async function pruneLoginAttempts(now = Date.now()) {
  await execute("DELETE FROM login_attempts WHERE window_started_at < ? AND blocked_until <= ?", [
    now - 24 * 60 * 60 * 1000,
    now
  ]);
  const pendingAuditGuard = process.env.NODE_ENV === "production" ? "AND externalized_at IS NOT NULL" : "";
  await execute(`
    DELETE FROM security_events
    WHERE event_type IN ('login_success', 'login_failed', 'login_unverified')
      AND created_at < ?
      ${pendingAuditGuard}
  `, [now - 365 * 24 * 60 * 60 * 1000]);
}

export function trustedProxyHops() {
  const raw = process.env.TRUSTED_PROXY_HOPS;
  const configuredHops = raw === undefined || raw === "" ? 1 : Number(raw);
  if (!Number.isSafeInteger(configuredHops) || configuredHops < 1) {
    throw new Error("TRUSTED_PROXY_HOPS harus berupa bilangan bulat positif.");
  }
  return configuredHops;
}

export async function consumeRateLimit(key: string, maximum: number, windowMs: number, now = Date.now()) {
  const attempt = await first<{ failed_attempts: number; window_started_at: number; blocked_until: number }>(
    "SELECT failed_attempts, window_started_at, blocked_until FROM login_attempts WHERE key = ?",
    [key]
  );
  if (attempt?.blocked_until && attempt.blocked_until > now) {
    return Math.ceil((attempt.blocked_until - now) / 1000);
  }
  await execute(`
    INSERT INTO login_attempts (key, failed_attempts, window_started_at, blocked_until)
    VALUES (?, 1, ?, 0)
    ON CONFLICT(key) DO UPDATE SET
      failed_attempts = CASE
        WHEN excluded.window_started_at - login_attempts.window_started_at >= ? THEN 1
        ELSE login_attempts.failed_attempts + 1
      END,
      window_started_at = CASE
        WHEN excluded.window_started_at - login_attempts.window_started_at >= ? THEN excluded.window_started_at
        ELSE login_attempts.window_started_at
      END,
      blocked_until = CASE
        WHEN (CASE
          WHEN excluded.window_started_at - login_attempts.window_started_at >= ? THEN 1
          ELSE login_attempts.failed_attempts + 1
        END) >= ? THEN excluded.window_started_at + ?
        ELSE 0
      END
  `, [key, now, windowMs, windowMs, windowMs, maximum, windowMs]);
  const updated = await first<{ blocked_until: number }>(
    "SELECT blocked_until FROM login_attempts WHERE key = ?",
    [key]
  );
  return updated?.blocked_until && updated.blocked_until > now
    ? Math.ceil((updated.blocked_until - now) / 1000)
    : null;
}

export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return request.headers.get("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export function clientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (!forwarded) return "unknown";
  const addresses = forwarded.split(",").map((address) => address.trim());
  const trustedHops = trustedProxyHops();
  if (addresses.length < trustedHops) return "unknown";
  const candidate = addresses[addresses.length - trustedHops];
  return candidate && isIP(candidate) ? candidate : "unknown";
}

export function createSecurityToken() {
  return randomBytes(32).toString("base64url");
}

export function hashSecurityToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
