import { db } from "../../../../lib/server/database";
import { getSessionUser, hashPassword, passwordStrength, sameOrigin, verifyPassword } from "../../../../lib/server/auth";
import { MAX_AUTH_REQUEST_BYTES, readJsonObject } from "../../../../lib/server/request-body";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  const sessionUser = await getSessionUser(request);
  if (!sessionUser) return Response.json({ message: "Sesi tidak valid." }, { status: 401 });
  const parsed = await readJsonObject<{ currentPassword?: unknown; password?: unknown }>(request, MAX_AUTH_REQUEST_BYTES);
  if (!parsed.ok) return Response.json({ message: parsed.message }, { status: parsed.status });
  const currentPassword = typeof parsed.value.currentPassword === "string" ? parsed.value.currentPassword : "";
  const password = typeof parsed.value.password === "string" ? parsed.value.password : "";
  if (currentPassword.length > 128 || password.length > 128) {
    return Response.json({ message: "Kata sandi terlalu panjang." }, { status: 400 });
  }
  if (password.length < 8 || passwordStrength(password) < 2) {
    return Response.json({ message: "Kata sandi baru minimal 8 karakter dan kombinasi huruf serta angka." }, { status: 400 });
  }
  const user = await db.prepare("SELECT password_salt, password_hash FROM users WHERE id = ?")
    .get(sessionUser.id) as { password_salt: string; password_hash: string } | undefined;
  if (!user || !await verifyPassword(currentPassword, user.password_salt, user.password_hash)) {
    return Response.json({ message: "Kata sandi saat ini salah." }, { status: 400 });
  }
  const credentials = await hashPassword(password);
  await db.batch([
    {
      sql: "UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?",
      args: [credentials.salt, credentials.hash, sessionUser.id]
    },
    { sql: "DELETE FROM sessions WHERE user_id = ?", args: [sessionUser.id] }
  ]);
  return new Response(JSON.stringify({ message: "Kata sandi berhasil diperbarui. Silakan masuk kembali." }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": "rekapan_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
    }
  });
}
