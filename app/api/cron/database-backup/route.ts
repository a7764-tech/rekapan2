import { createLockedDatabaseBackup } from "../../../../lib/server/database-backup";
import { isAuthorizedCron } from "../../../../lib/server/cron-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || process.env.CRON_SECRET.length < 32) {
    return Response.json({ message: "CRON_SECRET belum dikonfigurasi." }, { status: 503 });
  }
  if (!isAuthorizedCron(request)) return Response.json({ message: "Akses ditolak." }, { status: 401 });

  try {
    const backup = await createLockedDatabaseBackup();
    return Response.json(backup, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Scheduled database backup failed.", error instanceof Error ? error.message : "unknown error");
    return Response.json({ message: "Backup database ke penyimpanan terkunci gagal." }, { status: 503 });
  }
}
