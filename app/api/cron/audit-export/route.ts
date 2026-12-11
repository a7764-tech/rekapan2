import { flushPendingSecurityEvents } from "../../../../lib/server/database";
import { isAuthorizedCron } from "../../../../lib/server/cron-auth";
import { archiveConfig } from "../../../../lib/server/archive-storage";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || process.env.CRON_SECRET.length < 32) {
    return Response.json({ message: "CRON_SECRET belum dikonfigurasi." }, { status: 503 });
  }
  if (!isAuthorizedCron(request)) return Response.json({ message: "Akses ditolak." }, { status: 401 });

  try {
    archiveConfig();
    const result = await flushPendingSecurityEvents(1000);
    if (result.pending !== null && result.pending > 0) {
      return Response.json({ ...result, message: "Masih ada audit event yang menunggu ekspor." }, { status: 503 });
    }
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Scheduled audit export failed.");
    return Response.json({ message: "Ekspor audit ke penyimpanan terkunci gagal." }, { status: 503 });
  }
}
