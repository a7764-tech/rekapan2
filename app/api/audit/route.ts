import { db } from "../../../lib/server/database";
import { getSessionUser } from "../../../lib/server/auth";

export const dynamic = "force-dynamic";

type AuditEvent = {
  id: number;
  event_type: string;
  ip: string | null;
  created_at: number;
  target_id: string | null;
  details: string | null;
};

export async function GET(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return Response.json({ message: "Sesi tidak valid." }, { status: 401 });
  const beforeValue = new URL(request.url).searchParams.get("before");
  const before = beforeValue === null ? null : Number(beforeValue);
  if (beforeValue !== null && (!Number.isSafeInteger(before) || Number(before) < 1)) {
    return Response.json({ message: "Cursor audit tidak valid." }, { status: 400 });
  }
  const rows = before === null
    ? await db.prepare(`
      SELECT id, event_type, ip, created_at, target_id, details
      FROM security_events WHERE user_id = ?
      ORDER BY id DESC LIMIT 101
    `).all<AuditEvent>(user.id)
    : await db.prepare(`
      SELECT id, event_type, ip, created_at, target_id, details
      FROM security_events WHERE user_id = ? AND id < ?
      ORDER BY id DESC LIMIT 101
    `).all<AuditEvent>(user.id, before);
  const hasMore = rows.length > 100;
  const events = rows.slice(0, 100);
  return Response.json({
    events,
    nextCursor: hasMore ? String(events[events.length - 1].id) : null
  }, { headers: { "Cache-Control": "no-store" } });
}
