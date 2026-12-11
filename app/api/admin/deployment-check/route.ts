import { createHash, timingSafeEqual } from "node:crypto";
import { clientIp, trustedProxyHops } from "../../../../lib/server/auth";
import { first, pendingSecurityEventCount } from "../../../../lib/server/database";
import { inspectArchiveBucket, latestDatabaseBackup } from "../../../../lib/server/archive-storage";
import { verifySmtpConnection } from "../../../../lib/server/mail";

export const dynamic = "force-dynamic";

function reportFailure(check: string, error: unknown) {
  const errorType = error instanceof Error ? error.name : "UnknownError";
  console.error("Deployment check failed.", { check, errorType });
  return { ok: false, errorType };
}

function isAuthorized(request: Request) {
  const expected = process.env.SERVER_BACKUP_TOKEN;
  const supplied = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!expected || expected.length < 32 || !supplied) return false;
  const expectedHash = createHash("sha256").update(expected).digest();
  const suppliedHash = createHash("sha256").update(supplied).digest();
  return timingSafeEqual(expectedHash, suppliedHash);
}

async function checkDatabase() {
  await first<{ ok: number }>("SELECT 1 AS ok");
  return { ok: true };
}

async function checkArchive() {
  const bucket = await inspectArchiveBucket();
  const latest = await latestDatabaseBackup();
  const lastBackupAt = latest?.LastModified?.toISOString() || null;
  const backupFresh = latest?.LastModified
    ? Date.now() - latest.LastModified.getTime() <= 36 * 60 * 60 * 1000
    : false;
  return { ok: true, ...bucket, lastBackupAt, backupFresh };
}

async function checkSmtp() {
  const configured = Boolean(process.env.SMTP_HOST || process.env.SMTP_USER || process.env.SMTP_PASS);
  if (!configured) return { ok: true, configured: false };
  await verifySmtpConnection();
  return { ok: true, configured: true };
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) return Response.json({ message: "Akses ditolak." }, { status: 401 });

  const checks: Record<string, unknown> = {};
  const failures: string[] = [];

  const database = await checkDatabase().catch((error: unknown) => {
    failures.push("database");
    return reportFailure("database", error);
  });
  checks.database = database;

  const archive = await checkArchive().catch((error: unknown) => {
    failures.push("archive_storage");
    return reportFailure("archive_storage", error);
  });
  checks.archiveStorage = archive;
  if ("backupFresh" in archive && !archive.backupFresh) failures.push("recent_backup");

  const smtp = await checkSmtp().catch((error: unknown) => {
    failures.push("smtp");
    return reportFailure("smtp", error);
  });
  checks.smtp = smtp;

  const hops = trustedProxyHops();
  const forwarded = request.headers.get("x-forwarded-for");
  const chainLength = forwarded ? forwarded.split(",").length : 0;
  const proxyOk = Boolean(forwarded) && chainLength >= hops && clientIp(request) !== "unknown";
  checks.proxy = { ok: proxyOk, configuredHops: hops, forwardedChainLength: chainLength };
  if (!proxyOk) failures.push("trusted_proxy_chain");

  const cronConfigured = Boolean(process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 32);
  checks.cron = { configured: cronConfigured };
  if (!cronConfigured) failures.push("cron_secret");

  const pendingAuditEvents = await pendingSecurityEventCount().catch((error: unknown) => {
    reportFailure("audit_export_backlog", error);
    return null;
  });
  checks.pendingAuditEvents = pendingAuditEvents;
  if (pendingAuditEvents === null || pendingAuditEvents > 0) failures.push("audit_export_backlog");

  const restoreDrillDate = process.env.RESTORE_DRILL_AT ? Date.parse(process.env.RESTORE_DRILL_AT) : NaN;
  const restoreDrillAttested = Number.isFinite(restoreDrillDate) &&
    restoreDrillDate <= Date.now() &&
    Date.now() - restoreDrillDate <= 90 * 24 * 60 * 60 * 1000;
  checks.restoreDrill = {
    status: restoreDrillAttested ? "operator_attested" : "manual_required",
    lastAttestedAt: restoreDrillAttested ? new Date(restoreDrillDate).toISOString() : null,
    maxAgeDays: 90
  };
  if (!restoreDrillAttested) failures.push("restore_drill_required");

  const restoreInstructions = "Pulihkan backup terbaru ke database staging yang terpisah dan uji login serta data transaksi; kode tidak dapat membuktikan keberhasilan prosedur eksternal ini.";
  return Response.json({
    ready: failures.length === 0,
    failures,
    checks,
    restoreInstructions
  }, {
    status: failures.length === 0 ? 200 : 503,
    headers: { "Cache-Control": "no-store" }
  });
}
