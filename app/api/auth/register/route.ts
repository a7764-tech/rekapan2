import { db } from "../../../../lib/server/database";
import {
  createSession,
  hashPassword,
  passwordStrength,
  sameOrigin
} from "../../../../lib/server/auth";
import { MAX_AUTH_REQUEST_BYTES, readJsonObject } from "../../../../lib/server/request-body";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  const parsed = await readJsonObject<{ name?: unknown; email?: unknown; username?: unknown; password?: unknown }>(request, MAX_AUTH_REQUEST_BYTES);
  if (!parsed.ok) return Response.json({ message: parsed.message }, { status: parsed.status });
  const body = parsed.value;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!name || !email || !username || !password) return Response.json({ message: "Lengkapi semua kolom." }, { status: 400 });
  if (name.length > 80 || email.length > 254 || password.length > 128) {
    return Response.json({ message: "Nama, email, atau kata sandi melebihi batas panjang." }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Response.json({ message: "Format email belum benar." }, { status: 400 });
  if (!/^[a-z0-9_]{3,20}$/.test(username)) return Response.json({ message: "Nama pengguna 3–20 karakter: huruf kecil, angka, atau garis bawah." }, { status: 400 });
  if (password.length < 8 || passwordStrength(password) < 2) return Response.json({ message: "Kata sandi minimal 8 karakter dan kombinasi huruf serta angka." }, { status: 400 });
  if (await db.prepare("SELECT id FROM users WHERE username = ?").get(username)) return Response.json({ message: "Nama pengguna sudah dipakai." }, { status: 409 });
  if (await db.prepare("SELECT id FROM users WHERE email = ?").get(email)) return Response.json({ message: "Email sudah terdaftar." }, { status: 409 });
  const credentials = await hashPassword(password);
  let userId: number | bigint;
  try {
    const result = await db.prepare(
      "INSERT INTO users (username, name, email, password_salt, password_hash, created_at, email_verified) VALUES (?, ?, ?, ?, ?, ?, 1)"
    ).run(username, name, email, credentials.salt, credentials.hash, Date.now());
    if (result.lastInsertRowid === undefined) throw new Error("ID akun tidak terbentuk.");
    userId = result.lastInsertRowid;
  } catch {
    return Response.json({ message: "Pendaftaran gagal. Coba lagi." }, { status: 500 });
  }
  const token = await createSession(Number(userId));
  const cookie = `rekapan_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;
  return new Response(JSON.stringify({
    message: "Akun berhasil dibuat. Anda sudah masuk.",
    user: { id: Number(userId), username, name, email }
  }), {
    status: 201,
    headers: { "Content-Type": "application/json", "Set-Cookie": cookie }
  });
}
