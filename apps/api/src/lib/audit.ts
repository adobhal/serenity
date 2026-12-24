import type { Database } from '@whrep/db';
import { auditLogs } from '@whrep/db';

export interface AuditEventInput {
  actorUserId: number | null;
  actorEmail: string | null;
  action: string;
  targetType: string;
  targetId?: string | number | null;
  requestId?: string | null;
  ipAddress?: string | null;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
}

export async function writeAuditLog(db: Database, event: AuditEventInput): Promise<void> {
  await db.insert(auditLogs).values({
    actorUserId: event.actorUserId,
    actorEmail: event.actorEmail,
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId != null ? String(event.targetId) : null,
    requestId: event.requestId ?? null,
    ipAddress: event.ipAddress ?? null,
    beforeState: event.beforeState ?? null,
    afterState: event.afterState ?? null,
  });
}
