import { getSessionUser } from "../../../../lib/server/auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const user = await getSessionUser(request);
    return Response.json({ user });
  } catch (error) {
    console.error("Session lookup failed.", {
      errorType: error instanceof Error ? error.name : "UnknownError"
    });
    return Response.json({
      message: "Layanan akun belum siap. Periksa TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, konfigurasi production wajib di README, dan log server."
    }, { status: 503 });
  }
}
