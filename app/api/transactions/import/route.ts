import { db } from "../../../../lib/server/database";
import { clientIp, getSessionUser, sameOrigin } from "../../../../lib/server/auth";
import { CATEGORIES, isValidDate, rupiahToCents } from "../../../../lib/finance";
import { readJsonBody } from "../../../../lib/server/request-body";

export const dynamic = "force-dynamic";
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_IMPORT_TRANSACTIONS = 10_000;

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ message: "Permintaan lintas asal ditolak." }, { status: 403 });
  const user = await getSessionUser(request);
  if (!user) return Response.json({ message: "Sesi tidak valid." }, { status: 401 });
  const parsed = await readJsonBody(request, MAX_IMPORT_BYTES);
  if (!parsed.ok) return Response.json({ message: parsed.message }, { status: parsed.status });
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return Response.json({ message: "Format permintaan tidak valid." }, { status: 400 });
  }
  const body = parsed.value as { transactions?: unknown[] };
  if (!Array.isArray(body.transactions)) return Response.json({ message: "Format data impor tidak valid." }, { status: 400 });
  if (body.transactions.length > MAX_IMPORT_TRANSACTIONS) {
    return Response.json({ message: `Maksimal ${MAX_IMPORT_TRANSACTIONS} transaksi per impor.` }, { status: 413 });
  }
  if (body.transactions.length === 0) return Response.json({ imported: 0 });
  let imported = 0;
  const statements: { sql: string; args: (string | number)[] }[] = [];
  try {
    for (const [index, raw] of body.transactions.entries()) {
      if (!raw || typeof raw !== "object") throw new Error(`Data transaksi ke-${index + 1} tidak valid.`);
      const item = raw as Record<string, unknown>;
      const type = item.tipe;
      if (type !== "Pemasukan" && type !== "Pengeluaran") throw new Error(`Data transaksi ke-${index + 1} tidak valid.`);
      const cents = rupiahToCents(item.jumlah);
      if (cents === null || !CATEGORIES[type].some((category) => category.id === item.id_kategori) || !isValidDate(item.tanggal)) {
        throw new Error(`Data transaksi ke-${index + 1} tidak valid.`);
      }
      const id = typeof item.id === "string" && item.id ? item.id : crypto.randomUUID();
      const description = typeof item.deskripsi === "string" ? item.deskripsi.slice(0, 160) : "";
      const createdAt = typeof item.dibuat_pada === "string" ? item.dibuat_pada : new Date(`${item.tanggal}T00:00:00Z`).toISOString();
      statements.push({
        sql: `INSERT OR IGNORE INTO transactions (id, user_id, type, amount_cents, category_id, transaction_date, description, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [id, user.id, type, cents, String(item.id_kategori), String(item.tanggal), description, createdAt]
      });
    }
    statements.push({
      sql: "INSERT INTO security_events (user_id, event_type, ip, created_at, details) VALUES (?, 'transactions_imported', ?, ?, ?)",
      args: [user.id, clientIp(request), Date.now(), JSON.stringify({ submitted: body.transactions.length })]
    });
    const results = await db.batch(statements);
    imported = results.slice(0, -1).reduce((total, result) => total + Number(result.rowsAffected), 0);
  } catch (error) {
    return Response.json({ message: error instanceof Error ? error.message : "Impor gagal." }, { status: 400 });
  }
  return Response.json({ imported });
}
