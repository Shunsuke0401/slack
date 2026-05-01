import { db } from "../db/client.js";

export type NotificationEvent = "mention" | "dm";

export interface NotificationPayload {
  event: NotificationEvent;
  workspace_id: string;
  channel_id: string;
  message_id: string;
  from_user_id: string;
  from_email: string;
  text_preview: string;
  occurred_at: string;
}

export async function enqueueNotifications(userIds: string[], payload: NotificationPayload): Promise<void> {
  if (userIds.length === 0) return;
  const sql = db();
  // postgres lib's JSONValue type doesn't accept our payload's nested types
  // directly. Round-trip through JSON.parse to get an `any` shape that matches.
  // (Without sql.json, JSON-stringifying would store a quoted string in JSONB
  // instead of an object.)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const payloadAsJson: any = JSON.parse(JSON.stringify(payload));
  await sql`
    INSERT INTO notification_outbox (user_id, payload)
    SELECT u.id, ${sql.json(payloadAsJson)}
    FROM unnest(${userIds}::uuid[]) AS u(id)
  `;
}

const MAX_ATTEMPTS = 6;
const BASE_BACKOFF_MS = 30_000;

export function startDeliveryWorker(opts: { intervalMs?: number; logger?: { info: (...a: unknown[]) => void; error: (...a: unknown[]) => void } } = {}): { stop: () => void } {
  const intervalMs = opts.intervalMs ?? 5_000;
  const log = opts.logger ?? console;
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    try {
      await processOnce(log);
    } catch (err) {
      log.error("[notifications] tick failed:", err);
    } finally {
      if (!stopped) setTimeout(tick, intervalMs);
    }
  };

  setTimeout(tick, intervalMs);
  return {
    stop: () => {
      stopped = true;
    },
  };
}

async function processOnce(log: { info: (...a: unknown[]) => void; error: (...a: unknown[]) => void }): Promise<void> {
  const sql = db();
  const due = await sql<
    Array<{
      id: string;
      user_id: string;
      payload: NotificationPayload;
      attempts: number;
    }>
  >`
    SELECT id, user_id, payload, attempts
    FROM notification_outbox
    WHERE delivered_at IS NULL
      AND deliver_after <= NOW()
      AND attempts < ${MAX_ATTEMPTS}
    ORDER BY deliver_after ASC
    LIMIT 25
  `;

  for (const row of due) {
    const subRows = await sql<Array<{ url: string; events: string[]; active: boolean }>>`
      SELECT url, events, active FROM webhook_subscriptions WHERE user_id = ${row.user_id} LIMIT 1
    `;
    const sub = subRows[0];

    if (!sub || !sub.active || !sub.events.includes(row.payload.event)) {
      // No subscription / event not subscribed → mark delivered to drop it.
      await sql`UPDATE notification_outbox SET delivered_at = NOW() WHERE id = ${row.id}`;
      continue;
    }

    let success = false;
    let lastError: string | null = null;
    try {
      const res = await fetch(sub.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "ai-slack-webhook/1" },
        body: JSON.stringify(row.payload),
        signal: AbortSignal.timeout(10_000),
      });
      success = res.ok;
      if (!success) lastError = `${res.status} ${await res.text().catch(() => "")}`.slice(0, 500);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (success) {
      await sql`
        UPDATE notification_outbox
        SET delivered_at = NOW(), attempts = attempts + 1, last_error = NULL
        WHERE id = ${row.id}
      `;
    } else {
      const nextAttempts = row.attempts + 1;
      const backoffSeconds = (BASE_BACKOFF_MS * Math.pow(2, nextAttempts - 1)) / 1000;
      await sql`
        UPDATE notification_outbox
        SET attempts = ${nextAttempts},
            last_error = ${lastError},
            deliver_after = NOW() + make_interval(secs => ${backoffSeconds})
        WHERE id = ${row.id}
      `;
      log.info(`[notifications] delivery to ${sub.url} failed (attempt ${nextAttempts}): ${lastError}`);
    }
  }
}
