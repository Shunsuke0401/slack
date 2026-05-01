import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { db } from "../db/client.js";
import {
  requireChannelMember,
  requireUser,
  requireWorkspaceAdmin,
  requireWorkspaceMember,
} from "../lib/auth.js";

const CHANNEL_NAME_RE = /^[a-z0-9](?:[a-z0-9_.-]{0,38}[a-z0-9])?$/;

const createChannel = z.object({
  workspace_id: z.string().uuid(),
  name: z.string().regex(CHANNEL_NAME_RE, "channel name must be lowercase alphanumeric, _.- (1-40 chars)"),
  visibility: z.enum(["public", "private"]),
});

const listQuery = z.object({
  workspace_id: z.string().uuid(),
});

const addMember = z.object({
  user_id: z.string().uuid(),
});

export const channelRoutes: FastifyPluginAsync = async (app) => {
  app.post("/", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;

    const parsed = createChannel.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }
    if (!(await requireWorkspaceMember(reply, parsed.data.workspace_id, user.id))) return;

    const sql = db();
    try {
      const result = await sql.begin(async (tx) => {
        const ch = await tx<Array<{ id: string }>>`
          INSERT INTO channels (workspace_id, name, visibility, created_by)
          VALUES (${parsed.data.workspace_id}, ${parsed.data.name}, ${parsed.data.visibility}, ${user.id})
          RETURNING id, workspace_id, name, visibility, created_by, archived_at, created_at
        `;
        await tx`
          INSERT INTO channel_members (channel_id, user_id, role)
          VALUES (${ch[0]!.id}, ${user.id}, 'channel_admin')
        `;
        return ch[0]!;
      });
      return reply.send(result);
    } catch (err) {
      if (err instanceof Error && /unique/i.test(err.message)) {
        return reply.code(409).send({ code: "CONFLICT", message: "Channel name already taken in this workspace" });
      }
      throw err;
    }
  });

  app.get("/", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: "workspace_id query param required" });
    }
    if (!(await requireWorkspaceMember(reply, parsed.data.workspace_id, user.id))) return;

    const sql = db();
    const rows = await sql`
      SELECT c.id, c.name, c.visibility, c.created_by, c.archived_at, c.created_at,
             (cm.user_id IS NOT NULL) AS is_member
      FROM channels c
      LEFT JOIN channel_members cm
        ON cm.channel_id = c.id AND cm.user_id = ${user.id}
      WHERE c.workspace_id = ${parsed.data.workspace_id}
        AND c.archived_at IS NULL
        AND (c.visibility = 'public' OR cm.user_id IS NOT NULL)
        AND c.visibility != 'dm'
      ORDER BY c.created_at ASC
    `;
    return reply.send({ channels: rows });
  });

  app.post<{ Params: { channelId: string } }>("/:channelId/join", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const sql = db();
    const chRows = await sql<Array<{ workspace_id: string; visibility: string; archived_at: Date | null }>>`
      SELECT workspace_id, visibility, archived_at FROM channels WHERE id = ${req.params.channelId} LIMIT 1
    `;
    const ch = chRows[0];
    if (!ch) return reply.code(404).send({ code: "NOT_FOUND", message: "Channel not found" });
    if (ch.archived_at) return reply.code(400).send({ code: "INVALID_INPUT", message: "Channel is archived" });
    if (ch.visibility !== "public") {
      return reply.code(403).send({ code: "FORBIDDEN", message: "Cannot self-join a non-public channel" });
    }
    if (!(await requireWorkspaceMember(reply, ch.workspace_id, user.id))) return;

    await sql`
      INSERT INTO channel_members (channel_id, user_id, role)
      VALUES (${req.params.channelId}, ${user.id}, 'member')
      ON CONFLICT (channel_id, user_id) DO NOTHING
    `;
    return reply.send({ ok: true });
  });

  app.post<{ Params: { channelId: string } }>("/:channelId/leave", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const sql = db();
    const result = await sql`
      DELETE FROM channel_members
      WHERE channel_id = ${req.params.channelId} AND user_id = ${user.id}
    `;
    if (result.count === 0) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: "Not a member of this channel" });
    }
    return reply.send({ ok: true });
  });

  app.post<{ Params: { channelId: string } }>("/:channelId/members", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = addMember.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }

    const member = await requireChannelMember(reply, req.params.channelId, user.id);
    if (!member) return;

    const sql = db();

    // Either the inviter is a channel_admin, or a workspace admin/owner.
    if (member.role !== "channel_admin") {
      const wsRows = await sql<Array<{ role: string }>>`
        SELECT role FROM workspace_members
        WHERE workspace_id = ${member.workspace_id} AND user_id = ${user.id}
        LIMIT 1
      `;
      const wsRole = wsRows[0]?.role;
      if (wsRole !== "owner" && wsRole !== "admin") {
        return reply.code(403).send({
          code: "FORBIDDEN",
          message: "Need channel_admin or workspace admin/owner to add members",
        });
      }
    }

    const targetWsRows = await sql<Array<{ user_id: string }>>`
      SELECT user_id FROM workspace_members
      WHERE workspace_id = ${member.workspace_id} AND user_id = ${parsed.data.user_id}
      LIMIT 1
    `;
    if (!targetWsRows[0]) {
      return reply.code(400).send({
        code: "INVALID_INPUT",
        message: "User must be a workspace member before joining channels",
      });
    }

    await sql`
      INSERT INTO channel_members (channel_id, user_id, role)
      VALUES (${req.params.channelId}, ${parsed.data.user_id}, 'member')
      ON CONFLICT (channel_id, user_id) DO NOTHING
    `;
    return reply.send({ ok: true });
  });

  app.delete<{ Params: { channelId: string; userId: string } }>(
    "/:channelId/members/:userId",
    async (req, reply) => {
      const user = await requireUser(req, reply);
      if (!user) return;
      const member = await requireChannelMember(reply, req.params.channelId, user.id);
      if (!member) return;

      if (member.role !== "channel_admin") {
        const sql = db();
        const wsRows = await sql<Array<{ role: string }>>`
          SELECT role FROM workspace_members
          WHERE workspace_id = ${member.workspace_id} AND user_id = ${user.id}
          LIMIT 1
        `;
        const wsRole = wsRows[0]?.role;
        if (wsRole !== "owner" && wsRole !== "admin") {
          return reply.code(403).send({
            code: "FORBIDDEN",
            message: "Need channel_admin or workspace admin/owner to remove members",
          });
        }
      }

      const sql = db();
      const result = await sql`
        DELETE FROM channel_members
        WHERE channel_id = ${req.params.channelId} AND user_id = ${req.params.userId}
      `;
      if (result.count === 0) {
        return reply.code(404).send({ code: "NOT_FOUND", message: "Channel member not found" });
      }
      return reply.send({ ok: true });
    },
  );

  app.get<{ Params: { channelId: string } }>("/:channelId/members", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!(await requireChannelMember(reply, req.params.channelId, user.id))) return;

    const sql = db();
    const rows = await sql`
      SELECT cm.user_id, u.email, u.display_name, m.username, cm.role, cm.joined_at
      FROM channel_members cm
      JOIN channels c ON c.id = cm.channel_id
      JOIN users u ON u.id = cm.user_id
      LEFT JOIN workspace_members m
        ON m.workspace_id = c.workspace_id AND m.user_id = cm.user_id
      WHERE cm.channel_id = ${req.params.channelId}
      ORDER BY cm.joined_at ASC
    `;
    return reply.send({ members: rows });
  });

  app.post<{ Params: { channelId: string } }>("/:channelId/archive", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const member = await requireChannelMember(reply, req.params.channelId, user.id);
    if (!member) return;

    if (member.role !== "channel_admin") {
      const sql = db();
      const wsRows = await sql<Array<{ role: string }>>`
        SELECT role FROM workspace_members
        WHERE workspace_id = ${member.workspace_id} AND user_id = ${user.id}
        LIMIT 1
      `;
      const wsRole = wsRows[0]?.role;
      if (wsRole !== "owner" && wsRole !== "admin") {
        return reply.code(403).send({ code: "FORBIDDEN", message: "Need channel_admin or workspace admin/owner" });
      }
    }

    const sql = db();
    await sql`UPDATE channels SET archived_at = NOW() WHERE id = ${req.params.channelId}`;
    return reply.send({ ok: true });
  });
};
