import { createHash, timingSafeEqual } from "node:crypto";
import { createReadSnapshot, snapshotAll } from "../../../../lib/server/database";
import type { Transaction } from "@libsql/client";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 250;
const MAX_BACKUP_ROWS = 250_000;

type UserBackupRow = {
  id: number;
  username: string;
  name: string;
  email: string;
  created_at: number;
  email_verified: number;
};

type TransactionBackupRow = {
  id: string;
  user_id: number;
  type: string;
  amount_cents: number;
  category_id: string;
  transaction_date: string;
  description: string;
  created_at: string;
};

type AuditBackupRow = {
  id: number;
  user_id: number | null;
  event_type: string;
  ip: string | null;
  created_at: number;
  target_id: string | null;
  details: string | null;
};

async function* users(snapshot: Transaction) {
  let cursor = 0;
  while (true) {
    const rows = await snapshotAll<UserBackupRow>(snapshot, `
      SELECT id, username, name, email, created_at, email_verified
      FROM users WHERE id > ? ORDER BY id LIMIT ?
    `, [cursor, PAGE_SIZE]);
    if (rows.length === 0) return;
    for (const row of rows) {
      cursor = row.id;
      yield row;
    }
  }
}

async function* transactions(snapshot: Transaction) {
  let cursor = "";
  while (true) {
    const rows = await snapshotAll<TransactionBackupRow>(snapshot, `
      SELECT id, user_id, type, amount_cents, category_id, transaction_date, description, created_at
      FROM transactions WHERE id > ? ORDER BY id LIMIT ?
    `, [cursor, PAGE_SIZE]);
    if (rows.length === 0) return;
    for (const row of rows) {
      cursor = row.id;
      yield row;
    }
  }
}

async function* auditEvents(snapshot: Transaction) {
  let cursor = 0;
  while (true) {
    const rows = await snapshotAll<AuditBackupRow>(snapshot, `
      SELECT id, user_id, event_type, ip, created_at, target_id, details
      FROM security_events WHERE id > ? ORDER BY id LIMIT ?
    `, [cursor, PAGE_SIZE]);
    if (rows.length === 0) return;
    for (const row of rows) {
      cursor = row.id;
      yield row;
    }
  }
}

export async function GET(request: Request) {
  const configuredToken = process.env.SERVER_BACKUP_TOKEN;
  if (!configuredToken || configuredToken.length < 32) {
    return Response.json({ message: "Export backup server belum dikonfigurasi." }, { status: 503 });
  }
  const suppliedToken = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!suppliedToken) return Response.json({ message: "Token admin tidak valid." }, { status: 401 });
  const expectedHash = createHash("sha256").update(configuredToken).digest();
  const suppliedHash = createHash("sha256").update(suppliedToken).digest();
  if (!timingSafeEqual(expectedHash, suppliedHash)) {
    return Response.json({ message: "Token admin tidak valid." }, { status: 401 });
  }

  const snapshot = await createReadSnapshot();
  try {
    const counts = [
      await snapshot.execute("SELECT COUNT(*) AS count FROM users"),
      await snapshot.execute("SELECT COUNT(*) AS count FROM transactions"),
      await snapshot.execute("SELECT COUNT(*) AS count FROM security_events")
    ];
    const rowCount = counts.reduce((total, result) => total + Number(result.rows[0]?.count || 0), 0);
    if (rowCount > MAX_BACKUP_ROWS) {
      snapshot.close();
      return Response.json({ message: `Export dibatasi maksimal ${MAX_BACKUP_ROWS} baris.` }, { status: 413 });
    }
  } catch (error) {
    snapshot.close();
    throw error;
  }

  const encoder = new TextEncoder();
  const names = ["users", "transactions", "auditEvents"];
  const iterators: Array<() => AsyncGenerator<unknown>> = [
    () => users(snapshot),
    () => transactions(snapshot),
    () => auditEvents(snapshot)
  ];
  let iterator = iterators[0]();
  let phase = 0;
  let firstRow = true;
  let started = false;
  let finished = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (finished) return;
        if (!started) {
          const metadata = JSON.stringify({
            format: "rekapan-toko-server-backup",
            version: 1,
            exportedAt: new Date().toISOString()
          });
          controller.enqueue(encoder.encode(`${metadata.slice(0, -1)},"users":[`));
          started = true;
          return;
        }
        const parts: string[] = [];
        for (let rowCount = 0; rowCount < 32; rowCount++) {
          const next = await iterator.next();
          if (!next.done) {
            parts.push(`${firstRow ? "" : ","}${JSON.stringify(next.value)}`);
            firstRow = false;
            continue;
          }
          parts.push("]");
          phase++;
          if (phase === iterators.length) {
            parts.push("}");
            finished = true;
            snapshot.close();
            break;
          }
          parts.push(`,"${names[phase]}":[`);
          iterator = iterators[phase]();
          firstRow = true;
        }
        controller.enqueue(encoder.encode(parts.join("")));
        if (finished) controller.close();
      } catch (error) {
        finished = true;
        snapshot.close();
        controller.error(error);
      }
    },
    async cancel() {
      finished = true;
      try {
        await iterator.return(undefined);
      } finally {
        snapshot.close();
      }
    }
  });
  return new Response(body, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="rekapan-toko-server-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}
