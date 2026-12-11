import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import {
  GetObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import nextEnv from "@next/env";
import { createClient, type InValue } from "@libsql/client";
import { NodeHttpHandler } from "@smithy/node-http-handler";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

type BackupData = {
  format: string;
  version: number;
  counts: { users: number; transactions: number; auditEvents: number };
  users: Array<Record<string, unknown>>;
  transactions: Array<Record<string, unknown>>;
  auditEvents: Array<Record<string, unknown>>;
};

const MAX_BACKUP_ROWS = 250_000;
const MAX_BACKUP_BYTES = 256 * 1024 * 1024;

function assertRowCount(actual: unknown, label: string) {
  if (typeof actual !== "number" || !Number.isSafeInteger(actual) || actual < 0) {
    throw new Error(`Jumlah ${label} pada backup tidak valid.`);
  }
  return Number(actual);
}

function stringValue(row: Record<string, unknown>, key: string) {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`Field ${key} pada backup tidak valid.`);
  return value;
}

function numberValue(row: Record<string, unknown>, key: string) {
  const value = row[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new Error(`Field ${key} pada backup tidak valid.`);
  }
  return value;
}

function nullableStringValue(row: Record<string, unknown>, key: string) {
  const value = row[key];
  if (value !== null && typeof value !== "string") {
    throw new Error(`Field ${key} pada backup tidak valid.`);
  }
  return value;
}

async function insertRows(
  target: ReturnType<typeof createClient>,
  rows: Array<Record<string, unknown>>,
  createStatement: (row: Record<string, unknown>) => { sql: string; args: InValue[] }
) {
  for (let index = 0; index < rows.length; index += 100) {
    const statements = rows.slice(index, index + 100).map(createStatement);
    await target.batch(statements, "write");
  }
}

async function main() {
  if (process.env.RESTORE_TARGET_CONFIRMATION !== "restore-to-empty-staging") {
    throw new Error("Set RESTORE_TARGET_CONFIRMATION=restore-to-empty-staging hanya setelah memilih database staging kosong.");
  }
  const targetUrl = process.env.RESTORE_TARGET_URL;
  const targetToken = process.env.RESTORE_TARGET_AUTH_TOKEN;
  const restoreAccessKeyId = process.env.RESTORE_AWS_ACCESS_KEY_ID;
  const restoreSecretAccessKey = process.env.RESTORE_AWS_SECRET_ACCESS_KEY;
  if (!targetUrl || !targetToken) {
    throw new Error("RESTORE_TARGET_URL dan RESTORE_TARGET_AUTH_TOKEN wajib diatur.");
  }
  if (!restoreAccessKeyId || !restoreSecretAccessKey) {
    throw new Error("Kredensial IAM read-only RESTORE_AWS_ACCESS_KEY_ID dan RESTORE_AWS_SECRET_ACCESS_KEY wajib diatur.");
  }
  if (targetUrl === process.env.TURSO_DATABASE_URL) {
    throw new Error("Target restore tidak boleh sama dengan database production.");
  }

  const { archiveConfig, latestDatabaseBackup } = await import("../lib/server/archive-storage.ts");
  const config = archiveConfig();
  const s3 = new S3Client({
    region: process.env.AWS_REGION,
    maxAttempts: 2,
    requestHandler: new NodeHttpHandler({ connectionTimeout: 5000, socketTimeout: 30000 }),
    credentials: {
      accessKeyId: restoreAccessKeyId,
      secretAccessKey: restoreSecretAccessKey,
      sessionToken: process.env.RESTORE_AWS_SESSION_TOKEN
    }
  });
  const latest = await latestDatabaseBackup(s3);
  if (!latest?.Key) throw new Error("Tidak ada backup S3 yang tersedia.");
  const object = await s3.send(new GetObjectCommand({ Bucket: config.bucket, Key: latest.Key }));
  if (!object.Body) throw new Error("Objek backup S3 tidak memiliki isi.");
  if (object.ContentLength && object.ContentLength > MAX_BACKUP_BYTES) {
    throw new Error("File backup terkompresi melebihi batas ukuran restore.");
  }
  const compressed = Buffer.from(await object.Body.transformToByteArray());
  const uncompressed = gunzipSync(compressed, { maxOutputLength: MAX_BACKUP_BYTES });
  const parsed = JSON.parse(uncompressed.toString("utf8")) as BackupData;
  assert.equal(parsed.format, "rekapan-toko-encrypted-server-backup");
  assert.equal(parsed.version, 1);
  assert.ok(Array.isArray(parsed.users) && Array.isArray(parsed.transactions) && Array.isArray(parsed.auditEvents));
  assert.equal(assertRowCount(parsed.counts?.users, "users"), parsed.users.length);
  assert.equal(assertRowCount(parsed.counts?.transactions, "transactions"), parsed.transactions.length);
  assert.equal(assertRowCount(parsed.counts?.auditEvents, "auditEvents"), parsed.auditEvents.length);
  if (parsed.users.length + parsed.transactions.length + parsed.auditEvents.length > MAX_BACKUP_ROWS) {
    throw new Error(`Backup melebihi batas ${MAX_BACKUP_ROWS} baris.`);
  }

  const target = createClient({ url: targetUrl, authToken: targetToken });
  try {
    await target.batch([
      { sql: `CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL, email_verified INTEGER NOT NULL DEFAULT 0,
        email_verification_hash TEXT, email_verification_expires_at INTEGER,
        password_reset_hash TEXT, password_reset_expires_at INTEGER
      )` },
      { sql: `CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, type TEXT NOT NULL, amount_cents INTEGER NOT NULL,
        category_id TEXT NOT NULL, transaction_date TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL, FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )` },
      { sql: `CREATE TABLE IF NOT EXISTS security_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, event_type TEXT NOT NULL, ip TEXT,
        created_at INTEGER NOT NULL, target_id TEXT, details TEXT, externalized_at TEXT
      )` },
      { sql: "CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON transactions(user_id, transaction_date)" },
      { sql: "CREATE INDEX IF NOT EXISTS idx_security_events_user_created ON security_events(user_id, created_at DESC)" }
    ], "write");

    const existing = await Promise.all([
      target.execute("SELECT COUNT(*) AS count FROM users"),
      target.execute("SELECT COUNT(*) AS count FROM transactions"),
      target.execute("SELECT COUNT(*) AS count FROM security_events")
    ]);
    assert.ok(existing.every((result) => Number(result.rows[0]?.count || 0) === 0),
      "Target database must be empty; restore drill will not overwrite existing rows.");

    await insertRows(target, parsed.users, (row) => ({
      sql: `INSERT INTO users (id, username, name, email, password_salt, password_hash, created_at, email_verified)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        numberValue(row, "id"),
        stringValue(row, "username"),
        stringValue(row, "name"),
        stringValue(row, "email"),
        stringValue(row, "password_salt"),
        stringValue(row, "password_hash"),
        numberValue(row, "created_at"),
        numberValue(row, "email_verified")
      ]
    }));

    await insertRows(target, parsed.transactions, (row) => ({
      sql: `INSERT INTO transactions (id, user_id, type, amount_cents, category_id, transaction_date, description, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        stringValue(row, "id"),
        numberValue(row, "user_id"),
        stringValue(row, "type"),
        numberValue(row, "amount_cents"),
        stringValue(row, "category_id"),
        stringValue(row, "transaction_date"),
        stringValue(row, "description"),
        stringValue(row, "created_at")
      ]
    }));

    await insertRows(target, parsed.auditEvents, (row) => ({
      sql: `INSERT INTO security_events (id, user_id, event_type, ip, created_at, target_id, details, externalized_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        numberValue(row, "id"),
        row.user_id === null ? null : numberValue(row, "user_id"),
        stringValue(row, "event_type"),
        nullableStringValue(row, "ip"),
        numberValue(row, "created_at"),
        nullableStringValue(row, "target_id"),
        nullableStringValue(row, "details"),
        nullableStringValue(row, "externalized_at")
      ]
    }));

    const restored = await Promise.all([
      target.execute("SELECT COUNT(*) AS count FROM users"),
      target.execute("SELECT COUNT(*) AS count FROM transactions"),
      target.execute("SELECT COUNT(*) AS count FROM security_events")
    ]);
    assert.equal(Number(restored[0].rows[0]?.count || 0), parsed.counts.users);
    assert.equal(Number(restored[1].rows[0]?.count || 0), parsed.counts.transactions);
    assert.equal(Number(restored[2].rows[0]?.count || 0), parsed.counts.auditEvents);
    console.info(JSON.stringify({
      restoreDrill: "passed",
      sourceKey: latest.Key,
      restored: parsed.counts
    }));
  } finally {
    await target.close();
  }
}

main().catch((error: unknown) => {
  console.error("Restore drill failed.", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
});
