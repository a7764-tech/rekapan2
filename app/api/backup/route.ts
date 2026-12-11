import { db } from "../../../lib/server/database";
import { clientIp, getSessionUser, sameOrigin } from "../../../lib/server/auth";
import { CATEGORIES, isValidDate, rupiahToCents } from "../../../lib/finance";
import { readJsonBody } from "../../../lib/server/request-body";

export const dynamic = "force-dynamic";
const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
const MAX_TRANSACTIONS = 10_000;

type TransactionRow = {
  id: string;
  type: "Pemasukan" | "Pengeluaran";
  amount_cents: number;
  category_id: string;
  transaction_date: string;
  description: string;
  created_at: string;
};

export async function GET(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return Response.json({ message: "Sesi tidak valid." }, { status: 401 });
  const rows = await db.prepare(`
    SELECT id, type, amount_cents, category_id, transaction_date, description, created_at
    FROM transactions WHERE user_id = ? ORDER BY transaction_date, created_at
  `).all<TransactionRow>(user.id);
  return Response.json(
    {
      format: "rekapan-toko-backup",
      version: 2,
      exportedAt: new Date().toISOString(),
      transactions: rows.map((row) => ({
        id: row.id,
        tipe: row.type,
        jumlah_sen: row.amount_cents,
        id_kategori: row.category_id,
        tanggal: row.transaction_date,
        deskripsi: row.description,
        dibuat_pada: row.created_at
      }))
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  const user = await getSessionUser(request);
  if (!user) return Response.json({ message: "Sesi tidak valid." }, { status: 401 });
  const parsed = await readJsonBody(request, MAX_BACKUP_BYTES);
  if (!parsed.ok) {
    const message = parsed.status === 413 ? "File backup melebihi batas 5 MB." : parsed.message;
    return Response.json({ message }, { status: parsed.status });
  }
  const body = parsed.value as { format?: string; version?: number; transactions?: unknown[] } | null;
  if (!body || typeof body !== "object" || body.format !== "rekapan-toko-backup" ||
    (body.version !== 1 && body.version !== 2) || !Array.isArray(body.transactions)) {
    return Response.json({ message: "Format atau versi file backup tidak didukung." }, { status: 400 });
  }
  if (body.transactions.length > MAX_TRANSACTIONS) {
    return Response.json({ message: `Maksimal ${MAX_TRANSACTIONS} transaksi per file backup.` }, { status: 413 });
  }

  const statements: { sql: string; args: (string | number)[] }[] = [
    { sql: "DELETE FROM transactions WHERE user_id = ?", args: [user.id] }
  ];
  const ids = new Set<string>();
  for (const [index, raw] of body.transactions.entries()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return Response.json({ message: `Transaksi ke-${index + 1} tidak valid.` }, { status: 400 });
    }
    const item = raw as Record<string, unknown>;
    const type = item.tipe;
    const cents = body.version === 2
      ? typeof item.jumlah_sen === "number" && Number.isSafeInteger(item.jumlah_sen) && item.jumlah_sen > 0
        ? item.jumlah_sen
        : null
      : rupiahToCents(item.jumlah);
    if (
      (type !== "Pemasukan" && type !== "Pengeluaran") ||
      cents === null ||
      !CATEGORIES[type].some((category) => category.id === item.id_kategori) ||
      !isValidDate(item.tanggal)
    ) {
      return Response.json({ message: `Transaksi ke-${index + 1} tidak valid.` }, { status: 400 });
    }
    const id = typeof item.id === "string" && item.id.length > 0 ? item.id : crypto.randomUUID();
    if (ids.has(id)) return Response.json({ message: `ID transaksi duplikat pada transaksi ke-${index + 1}.` }, { status: 400 });
    ids.add(id);
    const description = typeof item.deskripsi === "string" ? item.deskripsi.slice(0, 160) : "";
    const createdAt = typeof item.dibuat_pada === "string" && !Number.isNaN(Date.parse(item.dibuat_pada))
      ? item.dibuat_pada
      : new Date(`${item.tanggal}T00:00:00Z`).toISOString();
    statements.push({
      sql: `INSERT INTO transactions (id, user_id, type, amount_cents, category_id, transaction_date, description, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [id, user.id, type, cents, String(item.id_kategori), String(item.tanggal), description, createdAt]
    });
  }

  statements.push({
    sql: "INSERT INTO security_events (user_id, event_type, ip, created_at, details) VALUES (?, 'transactions_restored', ?, ?, ?)",
    args: [user.id, clientIp(request), Date.now(), JSON.stringify({ restored: body.transactions.length })]
  });
  await db.batch(statements);
  return Response.json({ imported: body.transactions.length });
}
