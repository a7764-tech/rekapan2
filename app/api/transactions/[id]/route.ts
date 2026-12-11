import { db } from "../../../../lib/server/database";
import { clientIp, getSessionUser, sameOrigin } from "../../../../lib/server/auth";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  const user = await getSessionUser(request);
  if (!user) return Response.json({ message: "Sesi tidak valid." }, { status: 401 });
  const { id } = await context.params;
  const [deleted] = await db.batch([
    { sql: "DELETE FROM transactions WHERE id = ? AND user_id = ?", args: [id, user.id] },
    {
      sql: `INSERT INTO security_events (user_id, event_type, ip, created_at, target_id)
        SELECT ?, 'transaction_deleted', ?, ?, ? WHERE changes() > 0`,
      args: [user.id, clientIp(request), Date.now(), id]
    }
  ]);
  if (deleted.rowsAffected === 0) return Response.json({ message: "Transaksi tidak ditemukan." }, { status: 404 });
  return Response.json({ message: "Transaksi berhasil dihapus." });
}
