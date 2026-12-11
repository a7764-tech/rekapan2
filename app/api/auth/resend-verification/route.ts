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
  const now = Date.now();
  await pruneLoginAttempts(now);
  const retryAfter = await consumeRateLimit(`resend:${clientIp(request)}`, 5, 15 * 60 * 1000, now);
  if (retryAfter !== null) {
    return new Response(JSON.stringify({ message: "Terlalu banyak permintaan verifikasi. Coba lagi nanti.", retryAfter }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": String(retryAfter) }
    });
  }
  if (email) {
    const user = await db.prepare("SELECT id, email FROM users WHERE email = ?")
      .get(email) as { id: number; email: string } | undefined;
    if (user) {
      const token = createSecurityToken();
      await db.prepare(
        "UPDATE users SET email_verification_hash = ?, email_verification_expires_at = ? WHERE id = ?"
      ).run(hashSecurityToken(token), Date.now() + 24 * 60 * 60 * 1000, user.id);
      const verifyUrl = `${new URL(request.url).origin}/verify-email?token=${encodeURIComponent(token)}`;
      try {
        await sendMail({
          to: user.email,
          subject: "Verifikasi email Rekapan Toko",
          text: `Verifikasi akun Anda melalui tautan berikut:\n${verifyUrl}\nTautan berlaku 24 jam.`,
          html: `<p>Verifikasi akun Anda:</p><p><a href="${verifyUrl}">Verifikasi email</a></p><p>Tautan berlaku 24 jam.</p>`
        });
      } catch (error) {
        await db.prepare(
          "UPDATE users SET email_verification_hash = NULL, email_verification_expires_at = NULL WHERE id = ? AND email_verification_hash = ?"
        ).run(user.id, hashSecurityToken(token));
        console.error("Email delivery failed for verification resend.", error);
      }
    }
  }
  return Response.json({ message: "Jika email terdaftar dan belum diverifikasi, permintaan verifikasi akan diproses." });
}
