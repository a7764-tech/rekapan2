import {
  GetObjectLockConfigurationCommand,
  GetBucketVersioningCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type ObjectLockMode
} from "@aws-sdk/client-s3";
import { createHash, randomUUID } from "node:crypto";
import { Upload } from "@aws-sdk/lib-storage";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import type { Readable } from "node:stream";

const retentionDays = Number(process.env.ARCHIVE_RETENTION_DAYS || "365");
const configuredLockMode = process.env.ARCHIVE_OBJECT_LOCK_MODE || "GOVERNANCE";

export type ArchiveConfig = {
  bucket: string;
  kmsKeyId: string;
  retentionDays: number;
  lockMode: ObjectLockMode;
};

export function archiveConfig(): ArchiveConfig {
  const bucket = process.env.ARCHIVE_S3_BUCKET;
  const kmsKeyId = process.env.ARCHIVE_S3_KMS_KEY_ID;
  if (!process.env.AWS_REGION || !bucket || !kmsKeyId) {
    throw new Error("AWS_REGION, ARCHIVE_S3_BUCKET, dan ARCHIVE_S3_KMS_KEY_ID wajib dikonfigurasi.");
  }
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 1 || retentionDays > 36500) {
    throw new Error("ARCHIVE_RETENTION_DAYS harus berupa bilangan bulat antara 1 dan 36500.");
  }
  if (configuredLockMode !== "GOVERNANCE" && configuredLockMode !== "COMPLIANCE") {
    throw new Error("ARCHIVE_OBJECT_LOCK_MODE harus GOVERNANCE atau COMPLIANCE.");
  }
  return { bucket, kmsKeyId, retentionDays, lockMode: configuredLockMode };
}

let client: S3Client | undefined;

function getClient() {
  if (!client) {
    archiveConfig();
    client = new S3Client({
      region: process.env.AWS_REGION,
      maxAttempts: 2,
      requestHandler: new NodeHttpHandler({ connectionTimeout: 3000, socketTimeout: 10000 })
    });
  }
  return client;
}

function objectRetentionDate(config: ArchiveConfig) {
  return new Date(Date.now() + config.retentionDays * 24 * 60 * 60 * 1000);
}

export async function putLockedJson(prefix: "audit" | "database-backups", value: unknown) {
  const config = archiveConfig();
  const body = JSON.stringify(value);
  const auditRow = prefix === "audit" && value && typeof value === "object"
    ? value as { id?: unknown; created_at?: unknown }
    : undefined;
  const date = auditRow && typeof auditRow.created_at === "number" && Number.isFinite(auditRow.created_at)
    ? new Date(auditRow.created_at).toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const eventId = auditRow && Number.isSafeInteger(auditRow.id) ? String(auditRow.id) : randomUUID();
  const digest = createHash("sha256").update(body).digest("hex");
  const key = `${prefix}/${date}/${eventId}-${digest}.json`;
  try {
    await getClient().send(new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: body,
      ContentType: "application/json",
      ServerSideEncryption: "aws:kms",
      SSEKMSKeyId: config.kmsKeyId,
      ObjectLockMode: config.lockMode,
      ObjectLockRetainUntilDate: objectRetentionDate(config),
      ...(prefix === "audit" ? { IfNoneMatch: "*" } : {})
    }));
  } catch (error) {
    const statusCode = error && typeof error === "object" && "$metadata" in error
      ? (error.$metadata as { httpStatusCode?: number }).httpStatusCode
      : undefined;
    if (prefix !== "audit" || statusCode !== 412) throw error;
  }
  return key;
}

export async function putLockedStream(key: string, body: Readable, contentType: string, contentEncoding?: string) {
  const config = archiveConfig();
  const upload = new Upload({
    client: getClient(),
    queueSize: 1,
    leavePartsOnError: false,
    params: {
      Bucket: config.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      ContentEncoding: contentEncoding,
      ServerSideEncryption: "aws:kms",
      SSEKMSKeyId: config.kmsKeyId,
      ObjectLockMode: config.lockMode,
      ObjectLockRetainUntilDate: objectRetentionDate(config)
    }
  });
  await upload.done();
}

export async function inspectArchiveBucket() {
  const config = archiveConfig();
  const s3 = getClient();
  await s3.send(new HeadBucketCommand({ Bucket: config.bucket }));
  const [versioning, objectLock] = await Promise.all([
    s3.send(new GetBucketVersioningCommand({ Bucket: config.bucket })),
    s3.send(new GetObjectLockConfigurationCommand({ Bucket: config.bucket }))
  ]);
  if (versioning.Status !== "Enabled" || objectLock.ObjectLockConfiguration?.ObjectLockEnabled !== "Enabled") {
    throw new Error("S3 bucket harus mengaktifkan versioning dan Object Lock.");
  }
  return { bucket: config.bucket, versioningEnabled: true, objectLockEnabled: true };
}

export async function latestDatabaseBackup(s3 = getClient()) {
  const config = archiveConfig();
  let continuationToken: string | undefined;
  let latest: { Key?: string; LastModified?: Date } | undefined;
  do {
    const result = await s3.send(new ListObjectsV2Command({
      Bucket: config.bucket,
      Prefix: "database-backups/",
      MaxKeys: 1000,
      ContinuationToken: continuationToken
    }));
    for (const object of result.Contents || []) {
      if (object.Key && object.LastModified &&
          (!latest?.LastModified || object.LastModified > latest.LastModified)) {
        latest = { Key: object.Key, LastModified: object.LastModified };
      }
    }
    continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
  } while (continuationToken);
  return latest;
}
