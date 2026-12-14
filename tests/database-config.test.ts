import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import test from "node:test";

test("creates the local database directory before opening SQLite", () => {
  const databaseModule = pathToFileURL(join(process.cwd(), "lib", "server", "database.ts")).href;
  const workingDirectory = mkdtempSync(join(tmpdir(), "rekapan-local-db-test-"));
  try {
    const result = spawnSync(process.execPath, [
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      `const database = await import(${JSON.stringify(databaseModule)}); const row = await database.first("SELECT 1 AS ok"); if (Number(row?.ok) !== 1) process.exitCode = 1`
    ], {
      cwd: workingDirectory,
      encoding: "utf8",
      env: {
        ...process.env,
        NODE_ENV: "development",
        TURSO_DATABASE_URL: "",
        TURSO_AUTH_TOKEN: ""
      }
    });

    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(workingDirectory, "data", "rekapan.sqlite")), true);
  } finally {
    rmSync(workingDirectory, { recursive: true, force: true });
  }
});

test("production refuses local SQLite and requires external archive configuration", () => {
  const databaseModule = pathToFileURL(join(process.cwd(), "lib", "server", "database.ts")).href;
  const importProductionDatabase = (environment: Partial<NodeJS.ProcessEnv>) => spawnSync(process.execPath, [
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      `const database = await import(${JSON.stringify(databaseModule)}); await database.first("SELECT 1 AS ok")`
    ], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        ...environment,
        NODE_ENV: "production",
        NEXT_PHASE: "",
        AWS_REGION: "",
        ARCHIVE_S3_BUCKET: "",
        ARCHIVE_S3_KMS_KEY_ID: ""
      }
  });

  const localStorage = importProductionDatabase({
    TURSO_DATABASE_URL: "",
    TURSO_AUTH_TOKEN: ""
  });
  assert.notEqual(localStorage.status, 0);
  assert.match(localStorage.stderr, /TURSO_DATABASE_URL production harus berupa URL Turso\/libSQL remote/);

  const localFileUrl = importProductionDatabase({
    TURSO_DATABASE_URL: "file:should-not-be-opened.sqlite",
    TURSO_AUTH_TOKEN: "test-token"
  });
  assert.notEqual(localFileUrl.status, 0);
  assert.match(localFileUrl.stderr, /TURSO_DATABASE_URL production harus berupa URL Turso\/libSQL remote/);

  const missingArchive = importProductionDatabase({
    TURSO_DATABASE_URL: "libsql://test.example",
    TURSO_AUTH_TOKEN: "test-token"
  });
  assert.notEqual(missingArchive.status, 0);
  assert.match(missingArchive.stderr, /AWS_REGION, ARCHIVE_S3_BUCKET, dan ARCHIVE_S3_KMS_KEY_ID wajib/);
});
