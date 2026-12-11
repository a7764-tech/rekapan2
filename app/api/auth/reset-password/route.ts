import { db } from "../../../../lib/server/database";
import { hashPassword, hashSecurityToken, passwordStrength, sameOrigin } from "../../../../lib/server/auth";
import { MAX_AUTH_REQUEST_BYTES, readJsonObject } from "../../../../lib/server/request-body";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  const parsed = await readJsonObject<{ token?: unknown; password?: unknown }>(request, MAX_AUTH_REQUEST_BYTES);
  if (!parsed.ok) return Response.json({ message: parsed.message }, { status: parsed.status });
  const token = typeof parsed.value.token === "string" ? parsed.value.token.trim() : "";
  const password = typeof parsed.value.password === "string" ? parsed.value.password : "";
  if (!token || token.length > 128) return Response.json({ message: "Tautan pemulihan tidak valid." }, { status: 400 });
  if (password.length > 128) return Response.json({ message: "Kata sandi terlalu panjang." }, { status: 400 });
  if (password.length < 8 || passwordStrength(password) < 2) {
    return Response.json({ message: "Kata sandi minimal 8 karakter dan kombinasi huruf serta angka." }, { status: 400 });
  }
  const tokenHash = hashSecurityToken(token);
  const user = await db.prepare(`
    SELECT id FROM users
    WHERE password_reset_hash = ? AND password_reset_expires_at > ?
  `).get(tokenHash, Date.now()) as { id: number } | undefined;
  if (!user) return Response.json({ message: "Tautan pemulihan tidak valid atau sudah kedaluwarsa." }, { status: 400 });
  const credentials = await hashPassword(password);
  let updated: Awaited<ReturnType<typeof db.batch>>;
  try {
    updated = await db.batch([
      {
        sql: `UPDATE users SET password_salt = ?, password_hash = ?, password_reset_hash = NULL,
          password_reset_expires_at = NULL WHERE id = ? AND password_reset_hash = ? AND password_reset_expires_at > ?`,
        args: [credentials.salt, credentials.hash, user.id, tokenHash, Date.now()]
      },
      { sql: "DELETE FROM sessions WHERE user_id = ? AND changes() > 0", args: [user.id] }
    ]);
  } catch {
    return Response.json({ message: "Pemulihan kata sandi gagal." }, { status: 500 });
  }
  if (updated[0].rowsAffected === 0) {
    return Response.json({ message: "Tautan pemulihan tidak valid atau sudah kedaluwarsa." }, { status: 400 });
  }
  return Response.json({ message: "Kata sandi berhasil diperbarui. Silakan masuk kembali." });
}
