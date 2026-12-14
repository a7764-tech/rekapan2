import { db } from "../../../../lib/server/database";
import { clientIp, createSession, pruneLoginAttempts, sameOrigin, verifyPassword } from "../../../../lib/server/auth";
import { MAX_AUTH_REQUEST_BYTES, readJsonObject } from "../../../../lib/server/request-body";

export const dynamic = "force-dynamic";
const WINDOW_MS = 15 * 60 * 1000;

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  const parsed = await readJsonObject<{ username?: unknown; password?: unknown; remember?: unknown }>(request, MAX_AUTH_REQUEST_BYTES);
  if (!parsed.ok) return Response.json({ message: parsed.message }, { status: parsed.status });
  const body = parsed.value;
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-z0-9_]{3,20}$/.test(username) || !password || password.length > 128) {
    return Response.json({ message: "Nama pengguna atau kata sandi tidak valid." }, { status: 400 });
  }
  try {
    const ip = clientIp(request);
    const now = Date.now();
    await pruneLoginAttempts(now);
    const limits = [
      { key: `login:pair:${ip}:${username}`, maximum: 5 },
      { key: `login:user:${username}`, maximum: 10 },
      { key: `login:ip:${ip}`, maximum: 25 }
    ];
    const attempts = await Promise.all(limits.map(({ key }) => db.prepare(
      "SELECT blocked_until FROM login_attempts WHERE key = ?"
    ).get(key) as Promise<{ blocked_until: number }>));
    const blockedUntil = attempts.reduce((latest, attempt) => Math.max(latest, Number(attempt?.blocked_until || 0)), 0);
    if (blockedUntil > now) {
      const retryAfter = Math.ceil((blockedUntil - now) / 1000);
      return new Response(JSON.stringify({ message: "Terlalu banyak percobaan masuk. Coba lagi nanti.", retryAfter }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": String(retryAfter) }
      });
    }
    const user = await db.prepare(
      "SELECT id, username, name, email, password_salt, password_hash FROM users WHERE username = ?"
    ).get(username) as { id: number; username: string; name: string; email: string; password_salt: string; password_hash: string } | undefined;
    const passwordValid = user
      ? await verifyPassword(password, user.password_salt, user.password_hash)
      : false;
    if (!user || !passwordValid) {
      await db.batch(limits.map(({ key, maximum }) => ({
        sql: `INSERT INTO login_attempts (key, failed_attempts, window_started_at, blocked_until)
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
            END`,
        args: [key, now, WINDOW_MS, WINDOW_MS, WINDOW_MS, maximum, WINDOW_MS]
      })));
      await db.prepare("INSERT INTO security_events (user_id, event_type, ip, created_at) VALUES (?, ?, ?, ?)")
        .run(user?.id || null, "login_failed", ip, now);
      return Response.json({ message: "Nama pengguna atau kata sandi salah." }, { status: 401 });
    }
    await db.batch([
      ...limits.map(({ key }) => ({ sql: "DELETE FROM login_attempts WHERE key = ?", args: [key] })),
      { sql: "INSERT INTO security_events (user_id, event_type, ip, created_at) VALUES (?, ?, ?, ?)", args: [user.id, "login_success", ip, now] }
    ]);
    const token = await createSession(user.id);
    const cookie = `rekapan_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${body.remember === true ? "; Max-Age=2592000" : ""}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;
    return new Response(JSON.stringify({ user: { id: user.id, username: user.username, name: user.name, email: user.email } }), {
      status: 200,
      headers: { "Content-Type": "application/json", "Set-Cookie": cookie }
    });
  } catch (error) {
    console.error("Account login failed.", {
      errorType: error instanceof Error ? error.name : "UnknownError"
    });
    return Response.json({
      message: "Layanan masuk belum siap. Periksa TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, dan konfigurasi production wajib di README."
    }, { status: 503 });
  }
}
