import { db } from "../../../../lib/server/database";
import { clientIp, consumeRateLimit, createSecurityToken, hashSecurityToken, pruneLoginAttempts, sameOrigin } from "../../../../lib/server/auth";
import { sendMail } from "../../../../lib/server/mail";
import { MAX_AUTH_REQUEST_BYTES, readJsonObject } from "../../../../lib/server/request-body";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  const parsed = await readJsonObject<{ email?: unknown }>(request, MAX_AUTH_REQUEST_BYTES);
  if (!parsed.ok) return Response.json({ message: parsed.message }, { status: parsed.status });
  const email = typeof parsed.value.email === "string" ? parsed.value.email.trim().toLowerCase().slice(0, 254) : "";
  const ip = clientIp(request);
  const key = `forgot:${ip}`;
  const now = Date.now();
  await pruneLoginAttempts(now);
  const retryAfter = await consumeRateLimit(key, 5, 15 * 60 * 1000, now);
  if (retryAfter !== null) {
    return new Response(JSON.stringify({ message: "Terlalu banyak permintaan pemulihan. Coba lagi nanti.", retryAfter }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": String(retryAfter) }
    });
  }
  if (email) {
    const user = await db.prepare("SELECT id, email FROM users WHERE email = ?").get(email) as { id: number; email: string } | undefined;
    if (user) {
      const token = createSecurityToken();
      await db.prepare(
        "UPDATE users SET password_reset_hash = ?, password_reset_expires_at = ? WHERE id = ?"
      ).run(hashSecurityToken(token), Date.now() + 60 * 60 * 1000, user.id);
      const resetUrl = `${new URL(request.url).origin}/reset-password?token=${encodeURIComponent(token)}`;
      try {
        await sendMail({
          to: user.email,
          subject: "Pemulihan kata sandi Rekapan Toko",
          text: `Atur kata sandi baru melalui tautan berikut:\n${resetUrl}\nTautan berlaku 1 jam.`,
          html: `<p>Atur kata sandi baru:</p><p><a href="${resetUrl}">Atur ulang kata sandi</a></p><p>Tautan berlaku 1 jam.</p>`
        });
      } catch (error) {
        await db.prepare(
          "UPDATE users SET password_reset_hash = NULL, password_reset_expires_at = NULL WHERE id = ? AND password_reset_hash = ?"
        ).run(user.id, hashSecurityToken(token));
        console.error("Email delivery failed for password reset.", error);
      }
    }
  }
  return Response.json({
    message: "Jika email terdaftar, permintaan pemulihan akan diproses."
  });
}
