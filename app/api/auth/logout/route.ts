import { deleteSession, sameOrigin } from "../../../../lib/server/auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  await deleteSession(request);
  return new Response(JSON.stringify({ message: "Berhasil keluar." }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": "rekapan_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
    }
  });
}
