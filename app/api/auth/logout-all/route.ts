import { deleteAllSessions, getSessionUser, sameOrigin } from "../../../../lib/server/auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  const user = await getSessionUser(request);
  if (!user) return Response.json({ message: "Sesi tidak valid." }, { status: 401 });
  await deleteAllSessions(user.id);
  return new Response(JSON.stringify({ message: "Semua perangkat berhasil dikeluarkan." }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": "rekapan_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
    }
  });
}
