import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { createGzip } from "node:zlib";
import type { Transaction } from "@libsql/client";
import { createReadSnapshot, snapshotAll } from "./database";
import { archiveConfig, putLockedStream } from "./archive-storage";

const PAGE_SIZE = 250;
const MAX_BACKUP_ROWS = 250_000;

type KeysetRow = Record<string, unknown> & { id: string | number };

async function* pages<T extends KeysetRow>(
  snapshot: Transaction,
  sql: string,
  cursorKind: "number" | "string"
) {
  let cursor: number | string = cursorKind === "number" ? 0 : "";
  while (true) {
    const rows = await snapshotAll<T>(snapshot, sql, [cursor, PAGE_SIZE]);
    if (rows.length === 0) return;
    for (const row of rows) {
      cursor = row.id;
      yield row;
    }
  }
}

async function* jsonBackup(snapshot: Transaction, counts: Record<string, number>, exportedAt: string) {
  yield `${JSON.stringify({
    format: "rekapan-toko-encrypted-server-backup",
    version: 1,
    exportedAt,
    counts
  }).slice(0, -1)},"users":[`;

  let first = true;
  for await (const row of pages(snapshot, `
    SELECT id, username, name, email, password_salt, password_hash, created_at, email_verified
    FROM users WHERE id > ? ORDER BY id LIMIT ?
  `, "number")) {
    yield `${first ? "" : ","}${JSON.stringify(row)}`;
    first = false;
  }

  yield `],"transactions":[`;
  first = true;
  for await (const row of pages(snapshot, `
    SELECT id, user_id, type, amount_cents, category_id, transaction_date, description, created_at
    FROM transactions WHERE id > ? ORDER BY id LIMIT ?
  `, "string")) {
    yield `${first ? "" : ","}${JSON.stringify(row)}`;
    first = false;
  }

  yield `],"auditEvents":[`;
  first = true;
  for await (const row of pages(snapshot, `
    SELECT id, user_id, event_type, ip, created_at, target_id, details, externalized_at
    FROM security_events WHERE id > ? ORDER BY id LIMIT ?
  `, "number")) {
    yield `${first ? "" : ","}${JSON.stringify(row)}`;
    first = false;
  }
  yield "]}";
}

export async function createLockedDatabaseBackup() {
  archiveConfig();
  const snapshot = await createReadSnapshot();
  try {
    const counts = await Promise.all([
      snapshot.execute("SELECT COUNT(*) AS count FROM users"),
      snapshot.execute("SELECT COUNT(*) AS count FROM transactions"),
      snapshot.execute("SELECT COUNT(*) AS count FROM security_events")
    ]);
    const countMap = {
      users: Number(counts[0].rows[0]?.count || 0),
      transactions: Number(counts[1].rows[0]?.count || 0),
      auditEvents: Number(counts[2].rows[0]?.count || 0)
    };
    const rowCount = Object.values(countMap).reduce((total, count) => total + count, 0);
    if (rowCount > MAX_BACKUP_ROWS) {
      throw new Error(`Backup dibatasi maksimal ${MAX_BACKUP_ROWS} baris.`);
    }

    const date = new Date().toISOString().slice(0, 10);
    const key = `database-backups/${date}/${randomUUID()}.json.gz`;
    const source = Readable.from(jsonBackup(snapshot, countMap, new Date().toISOString()));
    await putLockedStream(key, source.pipe(createGzip()), "application/json", "gzip");
    return { key, rowCount, counts: countMap };
  } finally {
    snapshot.close();
  }
}
