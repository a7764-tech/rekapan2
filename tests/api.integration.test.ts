import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";

const backupToken = "integration-test-server-backup-token-2026";
let baseUrl = "";
let server: ChildProcess | undefined;
let serverOutput = "";
let databaseDirectory = "";

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function getFreePort() {
  const listener = createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Could not allocate a test port.");
  await new Promise<void>((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

async function waitForServer() {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server?.exitCode !== null && server?.exitCode !== undefined) {
      throw new Error(`Next.js test server exited early:\n${serverOutput}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/auth/me`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return;
    } catch {}
    await wait(500);
  }
  throw new Error(`Next.js test server did not become ready:\n${serverOutput}`);
}

async function postJson(path: string, value: unknown, cookie?: string, extraHeaders: Record<string, string> = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
      ...extraHeaders
    },
    body: JSON.stringify(value)
  });
}

async function createUser(username: string, email: string) {
  const registration = await postJson("/api/auth/register", {
    name: username,
    email,
    username,
    password: "SecurePass123!"
  });
  assert.equal(registration.status, 201);
  const setCookie = registration.headers.get("set-cookie");
  assert.ok(setCookie, "registration should create a login session immediately");
  const currentUser = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: setCookie.split(";")[0] }
  });
  assert.equal(currentUser.status, 200);
  assert.equal((await currentUser.json()).user.username, username);
}

async function login(username: string, password: string) {
  const response = await postJson("/api/auth/login", { username, password });
  assert.equal(response.status, 200);
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie);
  return setCookie.split(";")[0];
}

before(async () => {
  databaseDirectory = mkdtempSync(join(tmpdir(), "rekapan-api-test-"));
  const databaseFile = join(databaseDirectory, "test.sqlite").replace(/\\/g, "/");
  const port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  const nextCli = join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  server = spawn(process.execPath, [nextCli, "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: process.cwd(),
    windowsHide: true,
    env: {
      ...process.env,
      NODE_ENV: "development",
      NEXT_TELEMETRY_DISABLED: "1",
      TURSO_DATABASE_URL: `file:${databaseFile}`,
      TURSO_AUTH_TOKEN: "local-integration-test-token",
      SERVER_BACKUP_TOKEN: backupToken,
      CRON_SECRET: "",
      AWS_REGION: "",
      ARCHIVE_S3_BUCKET: "",
      ARCHIVE_S3_KMS_KEY_ID: "",
      TRUSTED_PROXY_HOPS: "2"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  server.stdout?.on("data", (chunk: Buffer) => { serverOutput = (serverOutput + chunk.toString()).slice(-20_000); });
  server.stderr?.on("data", (chunk: Buffer) => { serverOutput = (serverOutput + chunk.toString()).slice(-20_000); });
  await waitForServer();
}, { timeout: 120_000 });

after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise<void>((resolve) => server?.once("exit", () => resolve()));
    server.kill();
    await Promise.race([exited, wait(10_000)]);
  }
  if (databaseDirectory) rmSync(databaseDirectory, { recursive: true, force: true });
});

test("auth, transaction ownership, import, audit, and server backup APIs", async () => {
  const oversizedAuth = await postJson("/api/auth/login", {
    username: "shop_owner1",
    password: "wrong-password",
    padding: "x".repeat(17 * 1024)
  });
  assert.equal(oversizedAuth.status, 413);
  const unauthenticated = await fetch(`${baseUrl}/api/transactions`);
  assert.equal(unauthenticated.status, 401);
  const crossOrigin = await fetch(`${baseUrl}/api/transactions`, {
    method: "POST",
    headers: { Origin: "https://attacker.example", "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(crossOrigin.status, 403);

  await createUser("shop_owner1", "owner1@example.test");
  for (let attempt = 0; attempt < 5; attempt++) {
    const failedLogin = await postJson(
      "/api/auth/login",
      { username: "shop_owner1", password: "wrong-password" },
      undefined,
      { "X-Forwarded-For": "203.0.113.99, 198.51.100.8" }
    );
    assert.equal(failedLogin.status, 401);
  }
  const blockedLogin = await postJson(
    "/api/auth/login",
    { username: "shop_owner1", password: "wrong-password" },
    undefined,
    { "X-Forwarded-For": "203.0.113.99, 192.0.2.44" }
  );
  assert.equal(blockedLogin.status, 429);
  const ownerCookie = await login("shop_owner1", "SecurePass123!");

  await createUser("shop_owner2", "owner2@example.test");
  const otherCookie = await login("shop_owner2", "SecurePass123!");
  const undersizedProxyChain = await postJson(
    "/api/auth/login",
    { username: "shop_owner2", password: "wrong-password" },
    undefined,
    { "X-Forwarded-For": "192.0.2.77" }
  );
  assert.equal(undersizedProxyChain.status, 401);
  await createUser("shop_spray", "spray@example.test");
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await postJson(
      "/api/auth/login",
      { username: "shop_spray", password: "wrong-password" },
      undefined,
      { "X-Forwarded-For": `192.0.2.${attempt + 1}, 198.51.100.${attempt + 1}` }
    );
    assert.equal(response.status, 401);
  }
  const sprayedUserBlocked = await postJson(
    "/api/auth/login",
    { username: "shop_spray", password: "wrong-password" },
    undefined,
    { "X-Forwarded-For": "192.0.2.200, 198.51.100.200" }
  );
  assert.equal(sprayedUserBlocked.status, 429);

  const oversizedTransaction = await postJson("/api/transactions", {
    tipe: "Pemasukan",
    jumlah: "12.50",
    id_kategori: "penjualan",
    tanggal: "2026-12-10",
    deskripsi: "x".repeat(17 * 1024)
  }, ownerCookie);
  assert.equal(oversizedTransaction.status, 413);

  const created = await postJson("/api/transactions", {
    tipe: "Pemasukan",
    jumlah: "12.50",
    id_kategori: "penjualan",
    tanggal: "2026-12-10",
    deskripsi: "Kas harian"
  }, ownerCookie);
  assert.equal(created.status, 201);
  const createdBody = await created.json() as { transaction: { id: string } };
  assert.ok(createdBody.transaction.id);

  const otherTransactions = await fetch(`${baseUrl}/api/transactions`, { headers: { Cookie: otherCookie } });
  assert.deepEqual((await otherTransactions.json()).transactions, []);
  const forbiddenDelete = await fetch(`${baseUrl}/api/transactions/${createdBody.transaction.id}`, {
    method: "DELETE",
    headers: { Cookie: otherCookie }
  });
  assert.equal(forbiddenDelete.status, 404);

  const migrated = await postJson("/api/transactions/import", {
    transactions: [{
      id: "legacy-import-test",
      tipe: "Pengeluaran",
      jumlah: "3.75",
      id_kategori: "operasional",
      tanggal: "2026-12-09",
      deskripsi: "Data migrasi lama"
    }]
  }, ownerCookie);
  assert.equal(migrated.status, 200);
  assert.equal((await migrated.json()).imported, 1);

  const accountBackupResponse = await fetch(`${baseUrl}/api/backup`, { headers: { Cookie: ownerCookie } });
  assert.equal(accountBackupResponse.status, 200);
  const accountBackup = await accountBackupResponse.json();
  assert.equal(accountBackup.format, "rekapan-toko-backup");
  assert.equal(accountBackup.transactions.length, 2);

  const deleted = await fetch(`${baseUrl}/api/transactions/${createdBody.transaction.id}`, {
    method: "DELETE",
    headers: { Cookie: ownerCookie }
  });
  assert.equal(deleted.status, 200);

  const restored = await postJson("/api/backup", {
    format: "rekapan-toko-backup",
    version: 2,
    transactions: [{
      id: "restored-test-transaction",
      tipe: "Pemasukan",
      jumlah_sen: 500,
      id_kategori: "penjualan",
      tanggal: "2026-12-08",
      deskripsi: "Pulih",
      dibuat_pada: "2026-12-08T00:00:00.000Z"
    }]
  }, ownerCookie);
  assert.equal(restored.status, 200);

  const auditResponse = await fetch(`${baseUrl}/api/audit`, { headers: { Cookie: ownerCookie } });
  assert.equal(auditResponse.status, 200);
  const audit = await auditResponse.json() as { events: Array<{ event_type: string; target_id: string | null; ip: string | null }> };
  const invalidCursor = await fetch(`${baseUrl}/api/audit?before=invalid`, { headers: { Cookie: ownerCookie } });
  assert.equal(invalidCursor.status, 400);
  assert.ok(audit.events.some((event) => event.event_type === "transactions_imported"));
  assert.ok(audit.events.some((event) => event.event_type === "login_failed"));
  assert.ok(audit.events.some((event) => event.event_type === "login_failed" && event.ip === "203.0.113.99"));
  assert.ok(audit.events.some((event) =>
    event.event_type === "transaction_deleted" && event.target_id === createdBody.transaction.id
  ));
  assert.ok(audit.events.some((event) => event.event_type === "transactions_restored"));

  const deletedAll = await fetch(`${baseUrl}/api/transactions`, { method: "DELETE", headers: { Cookie: ownerCookie } });
  assert.equal(deletedAll.status, 200);
  assert.equal((await deletedAll.json()).deleted, 1);
  const ownerAuditAfterDeleteAll = await fetch(`${baseUrl}/api/audit`, { headers: { Cookie: ownerCookie } });
  const ownerAuditBody = await ownerAuditAfterDeleteAll.json() as { events: Array<{ event_type: string }> };
  assert.ok(ownerAuditBody.events.some((event) => event.event_type === "transactions_deleted_all"));
  const secondAudit = await fetch(`${baseUrl}/api/audit`, { headers: { Cookie: otherCookie } });
  const secondAuditBody = await secondAudit.json() as { events: Array<{ event_type: string; ip: string | null }> };
  assert.deepEqual(secondAuditBody.events.map((event) => event.event_type), ["login_failed", "login_success"]);
  assert.ok(secondAuditBody.events.some((event: { event_type: string; ip: string | null }) =>
    event.event_type === "login_failed" && event.ip === "unknown"
  ));

  const unauthorizedServerBackup = await fetch(`${baseUrl}/api/admin/backup`);
  assert.equal(unauthorizedServerBackup.status, 401);
  const unauthorizedDeploymentCheck = await fetch(`${baseUrl}/api/admin/deployment-check`);
  assert.equal(unauthorizedDeploymentCheck.status, 401);
  const unconfiguredCron = await fetch(`${baseUrl}/api/cron/audit-export`);
  assert.equal(unconfiguredCron.status, 503);
  const serverBackupResponse = await fetch(`${baseUrl}/api/admin/backup`, {
    headers: { Authorization: `Bearer ${backupToken}` }
  });
  assert.equal(serverBackupResponse.status, 200);
  assert.match(serverBackupResponse.headers.get("content-disposition") || "", /attachment/);
  const serverBackup = await serverBackupResponse.json();
  assert.equal(serverBackup.format, "rekapan-toko-server-backup");
  assert.equal(serverBackup.users.length, 3);
  assert.ok(serverBackup.users.every((user: Record<string, unknown>) =>
    !Object.hasOwn(user, "password_hash") && !Object.hasOwn(user, "password_salt")
  ));
  assert.ok(serverBackup.auditEvents.some((event: { event_type: string }) => event.event_type === "transaction_deleted"));

  const resetOutputStart = serverOutput.length;
  const forgotResponse = await postJson("/api/auth/forgot-password", { email: "owner1@example.test" });
  assert.equal(forgotResponse.status, 200);
  let resetToken: string | undefined;
  for (let attempt = 0; attempt < 40 && !resetToken; attempt++) {
    resetToken = serverOutput.slice(resetOutputStart).match(/reset-password\?token=([A-Za-z0-9_-]+)/)?.[1];
    if (!resetToken) await wait(100);
  }
  assert.ok(resetToken, "password recovery should emit a development-only test link");
  const reset = await postJson("/api/auth/reset-password", { token: resetToken, password: "NewSecure456!" });
  assert.equal(reset.status, 200);
  const reusedReset = await postJson("/api/auth/reset-password", { token: resetToken, password: "AnotherSecure789!" });
  assert.equal(reusedReset.status, 400);
  assert.equal((await fetch(`${baseUrl}/api/transactions`, { headers: { Cookie: ownerCookie } })).status, 401);

  const resetCookie = await login("shop_owner1", "NewSecure456!");
  const change = await postJson("/api/auth/change-password", {
    currentPassword: "NewSecure456!",
    password: "ChangedSecure789!"
  }, resetCookie);
  assert.equal(change.status, 200);
  assert.equal((await fetch(`${baseUrl}/api/transactions`, { headers: { Cookie: resetCookie } })).status, 401);

  const currentCookie = await login("shop_owner1", "ChangedSecure789!");
  const otherSessionCookie = await login("shop_owner1", "ChangedSecure789!");
  const logoutAll = await postJson("/api/auth/logout-all", {}, currentCookie);
  assert.equal(logoutAll.status, 200);
  assert.equal((await fetch(`${baseUrl}/api/transactions`, { headers: { Cookie: currentCookie } })).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/transactions`, { headers: { Cookie: otherSessionCookie } })).status, 401);
});
