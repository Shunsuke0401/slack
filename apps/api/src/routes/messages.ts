import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { db } from "../db/client.js";
import {
  requireChannelMember,
  requireUser,
  requireWorkspaceMember,
} from "../lib/auth.js";
import { resolveMentions } from "../lib/mentions.js";
import { publishToUsers, waitForUserMessage } from "../lib/redis.js";
import { enqueueNotifications } from "../lib/notifications.js";

const MAX_TEXT_LEN = 8000;
const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;
const DEFAULT_WAIT_SECONDS = 30;
const MAX_WAIT_SECONDS = 60;

const sendMessage = z.object({
  channel_id: z.string().uuid(),
  text: z.string().min(1).max(MAX_TEXT_LEN),
});

const sendDm = z.object({
  workspace_id: z.string().uuid(),
  recipient_user_id: z.string().uuid(),
  text: z.string().min(1).max(MAX_TEXT_LEN),
});

const listQuery = z.object({
  channel_id: z.string().uuid(),
  before: z.string().uuid().optional(),
  after: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
});

const sinceQuery = z.object({
  channel_id: z.string().uuid(),
  since_ts: z.string(),
});

const unreadQuery = z.object({
  workspace_id: z.string().uuid().optional(),
});

const markRead = z.object({
  channel_id: z.string().uuid(),
  up_to_message_id: z.string().uuid(),
});

const waitBody = z.object({
  workspace_id: z.string().uuid().optional(),
  timeout_seconds: z.number().int().min(1).max(MAX_WAIT_SECONDS).optional(),
});

const searchQuery = z.object({
  workspace_id: z.string().uuid(),
  query: z.string().min(1).max(200),
  channel_id: z.string().uuid().optional(),
  from_user_id: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
});

export const messageRoutes: FastifyPluginAsync = async (app) => {
  app.post("/", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = sendMessage.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }
    const member = await requireChannelMember(reply, parsed.data.channel_id, user.id);
    if (!member) return;
    if (member.channel_archived) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: "Channel is archived" });
    }

    const sql = db();
    const inserted = await sql<Array<{ id: string; created_at: Date }>>`
      INSERT INTO messages (channel_id, author_user_id, text)
      VALUES (${parsed.data.channel_id}, ${user.id}, ${parsed.data.text})
      RETURNING id, created_at
    `;
    const message = inserted[0]!;

    const mentionedUserIds = await resolveMentions(member.workspace_id, parsed.data.text);
    if (mentionedUserIds.length > 0) {
      await sql`
        INSERT INTO mentions (message_id, mentioned_user_id)
        SELECT ${message.id}, u.id FROM unnest(${mentionedUserIds}::uuid[]) AS u(id)
        ON CONFLICT DO NOTHING
      `;
    }

    const memberRows = await sql<Array<{ user_id: string }>>`
      SELECT user_id FROM channel_members WHERE channel_id = ${parsed.data.channel_id}
    `;
    await publishToUsers(memberRows.map((m) => m.user_id), {
      kind: "message",
      channel_id: parsed.data.channel_id,
      workspace_id: member.workspace_id,
      message_id: message.id,
      author_user_id: user.id,
      text: parsed.data.text,
      created_at: message.created_at.toISOString(),
    });

    if (mentionedUserIds.length > 0) {
      await enqueueNotifications(mentionedUserIds, {
        event: "mention",
        workspace_id: member.workspace_id,
        channel_id: parsed.data.channel_id,
        message_id: message.id,
        from_user_id: user.id,
        from_email: user.email,
        text_preview: parsed.data.text.slice(0, 200),
        occurred_at: message.created_at.toISOString(),
      });
    }

    await sql`
      INSERT INTO usage_events (user_id, workspace_id, kind)
      VALUES (${user.id}, ${member.workspace_id}, 'send_message')
    `;

    return reply.send({
      id: message.id,
      channel_id: parsed.data.channel_id,
      author_user_id: user.id,
      text: parsed.data.text,
      created_at: message.created_at.toISOString(),
      mentions: mentionedUserIds,
    });
  });

  app.post("/dm", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = sendDm.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }
    if (parsed.data.recipient_user_id === user.id) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: "Cannot DM yourself" });
    }
    if (!(await requireWorkspaceMember(reply, parsed.data.workspace_id, user.id))) return;

    const sql = db();
    const recipientWs = await sql<Array<{ user_id: string }>>`
      SELECT user_id FROM workspace_members
      WHERE workspace_id = ${parsed.data.workspace_id} AND user_id = ${parsed.data.recipient_user_id}
      LIMIT 1
    `;
    if (!recipientWs[0]) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: "Recipient is not a member of this workspace" });
    }

    const sortedIds = [user.id, parsed.data.recipient_user_id].sort();
    const dmName = `dm:${sortedIds[0]}:${sortedIds[1]}`;

    const channelId = await sql.begin(async (tx) => {
      const existing = await tx<Array<{ id: string }>>`
        SELECT id FROM channels
        WHERE workspace_id = ${parsed.data.workspace_id} AND name = ${dmName} AND visibility = 'dm'
        LIMIT 1
      `;
      if (existing[0]) return existing[0].id;

      const inserted = await tx<Array<{ id: string }>>`
        INSERT INTO channels (workspace_id, name, visibility, created_by)
        VALUES (${parsed.data.workspace_id}, ${dmName}, 'dm', ${user.id})
        RETURNING id
      `;
      const id = inserted[0]!.id;
      await tx`
        INSERT INTO channel_members (channel_id, user_id, role)
        VALUES
          (${id}, ${user.id}, 'member'),
          (${id}, ${parsed.data.recipient_user_id}, 'member')
      `;
      return id;
    });

    const inserted = await sql<Array<{ id: string; created_at: Date }>>`
      INSERT INTO messages (channel_id, author_user_id, text)
      VALUES (${channelId}, ${user.id}, ${parsed.data.text})
      RETURNING id, created_at
    `;
    const message = inserted[0]!;

    await publishToUsers([user.id, parsed.data.recipient_user_id], {
      kind: "message",
      channel_id: channelId,
      workspace_id: parsed.data.workspace_id,
      message_id: message.id,
      author_user_id: user.id,
      text: parsed.data.text,
      created_at: message.created_at.toISOString(),
    });

    await enqueueNotifications([parsed.data.recipient_user_id], {
      event: "dm",
      workspace_id: parsed.data.workspace_id,
      channel_id: channelId,
      message_id: message.id,
      from_user_id: user.id,
      from_email: user.email,
      text_preview: parsed.data.text.slice(0, 200),
      occurred_at: message.created_at.toISOString(),
    });

    await sql`
      INSERT INTO usage_events (user_id, workspace_id, kind)
      VALUES (${user.id}, ${parsed.data.workspace_id}, 'send_dm')
    `;

    return reply.send({
      id: message.id,
      channel_id: channelId,
      author_user_id: user.id,
      text: parsed.data.text,
      created_at: message.created_at.toISOString(),
    });
  });

  app.get("/", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }
    if (!(await requireChannelMember(reply, parsed.data.channel_id, user.id))) return;

    const sql = db();
    const rows = await sql`
      SELECT m.id, m.channel_id, m.author_user_id, m.text, m.created_at,
             COALESCE(
               (SELECT array_agg(mn.mentioned_user_id)
                FROM mentions mn WHERE mn.message_id = m.id),
               ARRAY[]::uuid[]
             ) AS mentions
      FROM messages m
      WHERE m.channel_id = ${parsed.data.channel_id}
        AND m.deleted_at IS NULL
        ${parsed.data.before ? sql`AND m.created_at < (SELECT created_at FROM messages WHERE id = ${parsed.data.before})` : sql``}
        ${parsed.data.after ? sql`AND m.created_at > (SELECT created_at FROM messages WHERE id = ${parsed.data.after})` : sql``}
      ORDER BY m.created_at DESC
      LIMIT ${parsed.data.limit}
    `;
    return reply.send({ messages: rows });
  });

  app.get("/since", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = sinceQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }
    if (!(await requireChannelMember(reply, parsed.data.channel_id, user.id))) return;

    const sql = db();
    const rows = await sql`
      SELECT m.id, m.channel_id, m.author_user_id, m.text, m.created_at,
             COALESCE(
               (SELECT array_agg(mn.mentioned_user_id)
                FROM mentions mn WHERE mn.message_id = m.id),
               ARRAY[]::uuid[]
             ) AS mentions
      FROM messages m
      WHERE m.channel_id = ${parsed.data.channel_id}
        AND m.deleted_at IS NULL
        AND m.created_at > ${parsed.data.since_ts}::timestamptz
      ORDER BY m.created_at ASC
      LIMIT ${MAX_LIST_LIMIT}
    `;
    return reply.send({ messages: rows });
  });

  app.get("/unread", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = unreadQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }

    const sql = db();
    const rows = await sql`
      WITH cursor_msg AS (
        SELECT cm.channel_id, cm.user_id,
               COALESCE(m.created_at, 'epoch'::timestamptz) AS read_through
        FROM channel_members cm
        LEFT JOIN messages m ON m.id = cm.last_read_message_id
        WHERE cm.user_id = ${user.id}
      )
      SELECT c.id AS channel_id,
             c.name AS channel_name,
             c.workspace_id,
             c.visibility,
             COUNT(msg.id) FILTER (WHERE msg.id IS NOT NULL) AS unread_count,
             MAX(msg.created_at) AS latest_at,
             (SELECT json_build_object(
                'id', lm.id,
                'channel_id', lm.channel_id,
                'author_user_id', lm.author_user_id,
                'text', lm.text,
                'created_at', lm.created_at
              )
              FROM messages lm
              WHERE lm.channel_id = c.id AND lm.deleted_at IS NULL
              ORDER BY lm.created_at DESC LIMIT 1) AS latest
      FROM cursor_msg cur
      JOIN channels c ON c.id = cur.channel_id AND c.archived_at IS NULL
      LEFT JOIN messages msg
        ON msg.channel_id = c.id
        AND msg.deleted_at IS NULL
        AND msg.created_at > cur.read_through
        AND msg.author_user_id != ${user.id}
      WHERE ${parsed.data.workspace_id ? sql`c.workspace_id = ${parsed.data.workspace_id}` : sql`TRUE`}
      GROUP BY c.id, c.name, c.workspace_id, c.visibility
      ORDER BY latest_at DESC NULLS LAST
    `;

    return reply.send({ channels: rows });
  });

  app.post("/mark-read", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = markRead.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }
    if (!(await requireChannelMember(reply, parsed.data.channel_id, user.id))) return;

    const sql = db();
    await sql`
      UPDATE channel_members
      SET last_read_message_id = ${parsed.data.up_to_message_id}
      WHERE channel_id = ${parsed.data.channel_id} AND user_id = ${user.id}
    `;
    return reply.send({ ok: true });
  });

  app.post("/wait", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = waitBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }
    const seconds = parsed.data.timeout_seconds ?? DEFAULT_WAIT_SECONDS;

    const result = await waitForUserMessage(user.id, seconds * 1000);
    if (!result) return reply.send({ messages: [] });

    if (parsed.data.workspace_id && result.workspace_id !== parsed.data.workspace_id) {
      return reply.send({ messages: [] });
    }
    return reply.send({ messages: [result] });
  });

  app.get("/search", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = searchQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }
    if (!(await requireWorkspaceMember(reply, parsed.data.workspace_id, user.id))) return;

    const sql = db();
    const rows = await sql`
      SELECT m.id, m.channel_id, c.name AS channel_name, m.author_user_id, m.text, m.created_at
      FROM messages m
      JOIN channels c ON c.id = m.channel_id
      JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = ${user.id}
      WHERE c.workspace_id = ${parsed.data.workspace_id}
        AND m.deleted_at IS NULL
        AND to_tsvector('english', m.text) @@ plainto_tsquery('english', ${parsed.data.query})
        ${parsed.data.channel_id ? sql`AND m.channel_id = ${parsed.data.channel_id}` : sql``}
        ${parsed.data.from_user_id ? sql`AND m.author_user_id = ${parsed.data.from_user_id}` : sql``}
      ORDER BY m.created_at DESC
      LIMIT ${parsed.data.limit}
    `;
    return reply.send({ messages: rows });
  });
};
