import { db } from "../../../../lib/server/database";
import { hashSecurityToken, sameOrigin } from "../../../../lib/server/auth";
import { MAX_AUTH_REQUEST_BYTES, readJsonObject } from "../../../../lib/server/request-body";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  const parsed = await readJsonObject<{ token?: unknown }>(request, MAX_AUTH_REQUEST_BYTES);
  if (!parsed.ok) return Response.json({ message: parsed.message }, { status: parsed.status });
  const token = typeof parsed.value.token === "string" ? parsed.value.token.trim() : "";
  if (!token || token.length > 128) return Response.json({ message: "Token tidak valid." }, { status: 400 });
  const tokenHash = hashSecurityToken(token);
  const user = await db.prepare(`
    SELECT id FROM users
    WHERE email_verification_hash = ? AND email_verification_expires_at > ?
  `).get(tokenHash, Date.now()) as { id: number } | undefined;
  if (!user) return Response.json({ message: "Tautan verifikasi tidak valid atau sudah kedaluwarsa." }, { status: 400 });
  const verified = await db.prepare(`
    UPDATE users
    SET email_verified = 1, email_verification_hash = NULL, email_verification_expires_at = NULL
    WHERE id = ? AND email_verification_hash = ? AND email_verification_expires_at > ?
  `).run(user.id, tokenHash, Date.now());
  if (verified.changes === 0) return Response.json({ message: "Tautan verifikasi tidak valid atau sudah kedaluwarsa." }, { status: 400 });
  return Response.json({ message: "Email berhasil diverifikasi." });
}
