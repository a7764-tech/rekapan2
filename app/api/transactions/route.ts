import { db } from "../../../lib/server/database";
import { clientIp, getSessionUser, sameOrigin } from "../../../lib/server/auth";
import type { AuthUser } from "../../../lib/server/auth";
import { CATEGORIES, isValidDate, rupiahToCents } from "../../../lib/finance";
import { MAX_TRANSACTION_REQUEST_BYTES, readJsonObject } from "../../../lib/server/request-body";

export const dynamic = "force-dynamic";

type Row = {
  id: string;
  type: "Pemasukan" | "Pengeluaran";
  amount_cents: number;
  category_id: string;
  transaction_date: string;
  description: string;
  created_at: string;
};

function mapRow(row: Row) {
  return {
    id: row.id,
    tipe: row.type,
    jumlah_sen: row.amount_cents,
    id_kategori: row.category_id,
    tanggal: row.transaction_date,
    deskripsi: row.description,
    dibuat_pada: row.created_at
  };
}

function databaseUnavailable(operation: string, error: unknown) {
  console.error(`Transaction ${operation} failed.`, {
    errorType: error instanceof Error ? error.name : "UnknownError"
  });
  return Response.json({
    message: "Layanan transaksi belum siap. Periksa konfigurasi database dan log server."
  }, { status: 503 });
}

export async function GET(request: Request) {
  try {
    const user = await getSessionUser(request);
    if (!user) return Response.json({ message: "Sesi tidak valid." }, { status: 401 });
    const rows = await db.prepare(`
      SELECT id, type, amount_cents, category_id, transaction_date, description, created_at
      FROM transactions WHERE user_id = ? ORDER BY transaction_date DESC, created_at DESC
    `).all(user.id) as Row[];
    return Response.json({ transactions: rows.map(mapRow) });
  } catch (error) {
    return databaseUnavailable("lookup", error);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  let user: AuthUser | null;
  try {
    user = await getSessionUser(request);
  } catch (error) {
    return databaseUnavailable("session lookup", error);
  }
  if (!user) return Response.json({ message: "Sesi tidak valid." }, { status: 401 });
  const parsed = await readJsonObject<{ tipe?: unknown; jumlah?: unknown; id_kategori?: unknown; tanggal?: unknown; deskripsi?: unknown }>(
    request,
    MAX_TRANSACTION_REQUEST_BYTES
  );
  if (!parsed.ok) return Response.json({ message: parsed.message }, { status: parsed.status });
  const body = parsed.value;
  const type = body.tipe;
  if (type !== "Pemasukan" && type !== "Pengeluaran") return Response.json({ message: "Tipe transaksi tidak valid." }, { status: 400 });
  const cents = rupiahToCents(body.jumlah);
  if (cents === null) return Response.json({ message: "Jumlah harus lebih besar dari nol." }, { status: 400 });
  if (!CATEGORIES[type].some((category) => category.id === body.id_kategori)) return Response.json({ message: "Pilih kategori yang tersedia." }, { status: 400 });
  if (!isValidDate(body.tanggal)) return Response.json({ message: "Pilih tanggal transaksi yang valid." }, { status: 400 });
  const categoryId = body.id_kategori as string;
  const transactionDate = body.tanggal as string;
  const id = crypto.randomUUID();
  const description = typeof body.deskripsi === "string" ? body.deskripsi.slice(0, 160) : "";
  const createdAt = new Date().toISOString();
  try {
    await db.prepare(`
      INSERT INTO transactions (id, user_id, type, amount_cents, category_id, transaction_date, description, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, user.id, type, cents, categoryId, transactionDate, description, createdAt);
  } catch (error) {
    return databaseUnavailable("save", error);
  }
  return Response.json({ transaction: mapRow({
    id, type, amount_cents: cents, category_id: categoryId, transaction_date: transactionDate, description, created_at: createdAt
  }) }, { status: 201 });
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  const user = await getSessionUser(request);
  if (!user) return Response.json({ message: "Sesi tidak valid." }, { status: 401 });
  const [deleted] = await db.batch([
    { sql: "DELETE FROM transactions WHERE user_id = ?", args: [user.id] },
    {
      sql: `INSERT INTO security_events (user_id, event_type, ip, created_at, details)
        SELECT ?, 'transactions_deleted_all', ?, ?, CAST(changes() AS TEXT) WHERE changes() > 0`,
      args: [user.id, clientIp(request), Date.now()]
    }
  ]);
  return Response.json({ message: "Semua transaksi berhasil dihapus.", deleted: Number(deleted.rowsAffected) });
}
