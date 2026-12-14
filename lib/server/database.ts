import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createClient, type InValue, type ResultSet, type Transaction } from "@libsql/client";
import { archiveConfig, putLockedJson } from "./archive-storage.ts";

const remoteUrl = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
const isRemoteDatabaseUrl = remoteUrl?.startsWith("libsql://") || remoteUrl?.startsWith("https://");

const localFile = join(process.cwd(), "data", "rekapan.sqlite").replace(/\\/g, "/");
let client: ReturnType<typeof createClient> | undefined;

type Statement = { sql: string; args?: InValue[] };

async function initialize() {
  const isProductionRuntime = process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build";
  if (isProductionRuntime && !isRemoteDatabaseUrl) {
    throw new Error("TURSO_DATABASE_URL production harus berupa URL Turso/libSQL remote; SQLite lokal hanya tersedia untuk development.");
  }
  if (isProductionRuntime) {
    archiveConfig();
    if (!process.env.ARCHIVE_S3_BUCKET || !process.env.ARCHIVE_S3_KMS_KEY_ID || !process.env.AWS_REGION) {
      throw new Error("AWS_REGION, ARCHIVE_S3_BUCKET, dan ARCHIVE_S3_KMS_KEY_ID wajib diatur di production.");
    }
    if (!process.env.CRON_SECRET || process.env.CRON_SECRET.length < 32) {
      throw new Error("CRON_SECRET minimal 32 karakter wajib diatur di production.");
    }
    if (!process.env.SERVER_BACKUP_TOKEN || process.env.SERVER_BACKUP_TOKEN.length < 32) {
      throw new Error("SERVER_BACKUP_TOKEN minimal 32 karakter wajib diatur di production.");
    }
    const trustedHops = Number(process.env.TRUSTED_PROXY_HOPS);
    if (!Number.isSafeInteger(trustedHops) || trustedHops < 1) {
      throw new Error("TRUSTED_PROXY_HOPS harus diatur sebagai bilangan bulat positif di production.");
    }
  }
  if (remoteUrl && !authToken) {
    throw new Error("TURSO_AUTH_TOKEN wajib diatur jika TURSO_DATABASE_URL digunakan.");
  }
  if (!remoteUrl) mkdirSync(join(process.cwd(), "data"), { recursive: true });

  client = createClient({
    url: remoteUrl || `file:${localFile}`,
    authToken
  });
  const database = client;

  const statements = [
    `CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      email_verification_hash TEXT,
      email_verification_expires_at INTEGER,
      password_reset_hash TEXT,
      password_reset_expires_at INTEGER
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      category_id TEXT NOT NULL,
      transaction_date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    "CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON transactions(user_id, transaction_date)",
    `CREATE TABLE IF NOT EXISTS login_attempts (
      key TEXT PRIMARY KEY,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      window_started_at INTEGER NOT NULL,
      blocked_until INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS security_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      event_type TEXT NOT NULL,
      ip TEXT,
      created_at INTEGER NOT NULL,
      target_id TEXT,
      details TEXT,
      externalized_at TEXT
    )`
  ];
  await database.batch(statements, "write");
  const columns = await database.execute("PRAGMA table_info(users)");
  const names = new Set(columns.rows.map((row) => String(row.name)));
  const migrations: [string, string][] = [
    ["email_verified", "INTEGER NOT NULL DEFAULT 0"],
    ["email_verification_hash", "TEXT"],
    ["email_verification_expires_at", "INTEGER"],
    ["password_reset_hash", "TEXT"],
    ["password_reset_expires_at", "INTEGER"]
  ];
  for (const [name, definition] of migrations) {
    if (names.has(name)) continue;
    try {
      await database.execute(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
    } catch (error) {
      const currentColumns = await database.execute("PRAGMA table_info(users)");
      const alreadyAdded = currentColumns.rows.some((row) => String(row.name) === name);
      if (!alreadyAdded) throw error;
    }
  }
  const eventColumns = await database.execute("PRAGMA table_info(security_events)");
  const eventNames = new Set(eventColumns.rows.map((row) => String(row.name)));
  for (const [name, definition] of [
    ["target_id", "TEXT"],
    ["details", "TEXT"],
    ["externalized_at", "TEXT"]
  ] as const) {
    if (eventNames.has(name)) continue;
    try {
      await database.execute(`ALTER TABLE security_events ADD COLUMN ${name} ${definition}`);
    } catch (error) {
      const currentColumns = await database.execute("PRAGMA table_info(security_events)");
      const alreadyAdded = currentColumns.rows.some((row) => String(row.name) === name);
      if (!alreadyAdded) throw error;
    }
  }
  await database.execute("CREATE INDEX IF NOT EXISTS idx_security_events_user_created ON security_events(user_id, created_at DESC)");
  await database.execute(
    "UPDATE users SET email_verified = 1 WHERE email_verified = 0 AND email_verification_hash IS NULL"
  );
}

let initialized: Promise<void> | undefined;

function getClient() {
  if (!client) throw new Error("Database client has not been initialized.");
  return client;
}

function ensureInitialized() {
  if (!initialized) initialized = initialize();
  return initialized;
}

type SecurityEventRow = {
  id: number;
  user_id: number | null;
  event_type: string;
  ip: string | null;
  created_at: number;
  target_id: string | null;
  details: string | null;
};

async function flushSecurityEventOutbox(limit: number, throwOnFailure: boolean) {
  if (!process.env.ARCHIVE_S3_BUCKET) return { exported: 0, pending: null, skipped: true };
  await ensureInitialized();
  const database = getClient();
  const rows = await database.execute({
    sql: `SELECT id, user_id, event_type, ip, created_at, target_id, details
      FROM security_events WHERE externalized_at IS NULL ORDER BY id LIMIT ?`,
    args: [limit]
  });
  let exported = 0;
  for (const row of rows.rows as unknown as SecurityEventRow[]) {
    try {
      await putLockedJson("audit", row);
      await database.execute({
        sql: "UPDATE security_events SET externalized_at = ? WHERE id = ? AND externalized_at IS NULL",
        args: [new Date().toISOString(), row.id]
      });
      exported++;
    } catch (error) {
      if (throwOnFailure) throw error;
      console.error("Audit event could not be copied to locked storage.", { eventId: row.id });
      break;
    }
  }
  const pending = await database.execute(
    "SELECT COUNT(*) AS count FROM security_events WHERE externalized_at IS NULL"
  );
  return { exported, pending: Number(pending.rows[0]?.count || 0), skipped: false };
}

async function tryFlushSecurityEvents() {
  await flushSecurityEventOutbox(25, false);
}

export async function flushPendingSecurityEvents(limit = 250) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    throw new Error("Batas ekspor audit harus antara 1 dan 1000.");
  }
  return flushSecurityEventOutbox(limit, true);
}

export async function pendingSecurityEventCount() {
  await ensureInitialized();
  const result = await getClient().execute(
    "SELECT COUNT(*) AS count FROM security_events WHERE externalized_at IS NULL"
  );
  return Number(result.rows[0]?.count || 0);
}

export async function execute(sql: string, args: InValue[] = []): Promise<ResultSet> {
  await ensureInitialized();
  const result = await getClient().execute({ sql, args });
  if (/\binsert\s+(?:or\s+\w+\s+)?into\s+security_events\b/i.test(sql)) {
    await tryFlushSecurityEvents();
  }
  return result;
}

export async function first<T>(sql: string, args: InValue[] = []): Promise<T | undefined> {
  const result = await execute(sql, args);
  return result.rows[0] as T | undefined;
}

export async function all<T>(sql: string, args: InValue[] = []): Promise<T[]> {
  const result = await execute(sql, args);
  return result.rows as T[];
}

export async function batch(statements: Statement[]) {
  await ensureInitialized();
  const result = await getClient().batch(statements, "write");
  if (statements.some(({ sql }) => /\binsert\s+(?:or\s+\w+\s+)?into\s+security_events\b/i.test(sql))) {
    await tryFlushSecurityEvents();
  }
  return result;
}

export async function transaction(statements: Statement[]) {
  return batch(statements);
}

export async function createReadSnapshot(): Promise<Transaction> {
  await ensureInitialized();
  return getClient().transaction("read");
}

export async function snapshotAll<T>(snapshot: Transaction, sql: string, args: InValue[] = []): Promise<T[]> {
  const result = await snapshot.execute({ sql, args });
  return result.rows as T[];
}

export const db = {
  prepare(sql: string) {
    return {
      get: async <T>(...args: InValue[]) => first<T>(sql, args),
      all: async <T>(...args: InValue[]) => all<T>(sql, args),
      run: async (...args: InValue[]) => {
        const result = await execute(sql, args);
        return { changes: result.rowsAffected, lastInsertRowid: result.lastInsertRowid };
      }
    };
  },
  batch: transaction
};

export const storageMode = remoteUrl ? "turso" : "local";
