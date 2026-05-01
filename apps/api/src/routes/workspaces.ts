import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { db } from "../db/client.js";
import {
  requireUser,
  requireWorkspaceAdmin,
  requireWorkspaceMember,
  requireWorkspaceOwner,
} from "../lib/auth.js";
import { hashToken, generateToken } from "../lib/tokens.js";
import { inviteEmailBody, sendEmail } from "../lib/email.js";
import { loadConfig } from "../config.js";

const INVITE_TTL_DAYS = 7;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_.-]{0,30})$/;

function generateInviteCode(): string {
  const raw = generateToken().replace(/[^A-Z0-9]/gi, "").slice(0, 12).toUpperCase();
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function defaultUsername(email: string): string {
  const local = email.split("@")[0] ?? "user";
  const cleaned = local.toLowerCase().replace(/[^a-z0-9_.-]/g, "");
  return cleaned || `user${Math.floor(Math.random() * 9000 + 1000)}`;
}

const createWorkspace = z.object({
  name: z.string().min(1).max(100),
  slug: z.string().regex(SLUG_RE, "slug must be 1-40 chars, lowercase alphanumeric or hyphens"),
  username: z.string().regex(USERNAME_RE).optional(),
});

const inviteMember = z.object({
  email: z.string().email(),
  role: z.enum(["admin", "member"]).optional(),
});

const redeemInvite = z.object({
  code: z.string().min(1),
  username: z.string().regex(USERNAME_RE).optional(),
});

const transferOwnership = z.object({
  new_owner_user_id: z.string().uuid(),
});

export const workspaceRoutes: FastifyPluginAsync = async (app) => {
  app.post("/", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;

    const parsed = createWorkspace.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }

    const sql = db();
    const username = parsed.data.username ?? defaultUsername(user.email);

    try {
      const result = await sql.begin(async (tx) => {
        const ws = await tx<Array<{ id: string; slug: string; name: string; created_at: Date }>>`
          INSERT INTO workspaces (slug, name, owner_user_id)
          VALUES (${parsed.data.slug}, ${parsed.data.name}, ${user.id})
          RETURNING id, slug, name, created_at
        `;
        await tx`
          INSERT INTO workspace_members (workspace_id, user_id, role, username)
          VALUES (${ws[0]!.id}, ${user.id}, 'owner', ${username})
        `;
        return ws[0]!;
      });
      return reply.send({ ...result, owner_user_id: user.id });
    } catch (err) {
      if (err instanceof Error && /unique/i.test(err.message)) {
        return reply.code(409).send({ code: "CONFLICT", message: "Workspace slug already taken" });
      }
      throw err;
    }
  });

  app.get("/", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const sql = db();
    const rows = await sql`
      SELECT w.id, w.slug, w.name, w.owner_user_id, w.created_at, m.role, m.username
      FROM workspace_members m
      JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = ${user.id}
      ORDER BY w.created_at DESC
    `;
    return reply.send({ workspaces: rows });
  });

  app.post<{ Params: { workspaceId: string } }>("/:workspaceId/invites", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const member = await requireWorkspaceAdmin(reply, req.params.workspaceId, user.id);
    if (!member) return;

    const parsed = inviteMember.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }

    const sql = db();
    const config = loadConfig();
    const code = generateInviteCode();
    const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);

    const wsRows = await sql<Array<{ name: string }>>`
      SELECT name FROM workspaces WHERE id = ${req.params.workspaceId} LIMIT 1
    `;
    const ws = wsRows[0];
    if (!ws) {
      return reply.code(404).send({ code: "NOT_FOUND", message: "Workspace not found" });
    }

    const inserted = await sql<Array<{ id: string }>>`
      INSERT INTO workspace_invites
        (workspace_id, email, role, code_hash, expires_at, created_by_user_id)
      VALUES
        (${req.params.workspaceId}, ${parsed.data.email}, ${parsed.data.role ?? "member"},
         ${hashToken(code)}, ${expiresAt}, ${user.id})
      RETURNING id
    `;

    const body = inviteEmailBody({
      workspaceName: ws.name,
      inviterEmail: user.email,
      inviteCode: code,
      activationUrl: `${config.WEB_BASE_URL}/activate`,
    });

    try {
      await sendEmail({ to: parsed.data.email, ...body });
    } catch (err) {
      app.log.error({ err }, "invite email send failed");
    }

    return reply.send({
      id: inserted[0]!.id,
      email: parsed.data.email,
      expires_at: expiresAt.toISOString(),
      // Return the plain code so admin can also share it out-of-band.
      code,
    });
  });

  app.get<{ Params: { workspaceId: string } }>("/:workspaceId/invites", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!(await requireWorkspaceAdmin(reply, req.params.workspaceId, user.id))) return;

    const sql = db();
    const rows = await sql`
      SELECT id, email, role, expires_at, redeemed_at, created_at
      FROM workspace_invites
      WHERE workspace_id = ${req.params.workspaceId}
        AND redeemed_at IS NULL
        AND expires_at > NOW()
      ORDER BY created_at DESC
    `;
    return reply.send({ invites: rows });
  });

  app.delete<{ Params: { workspaceId: string; inviteId: string } }>(
    "/:workspaceId/invites/:inviteId",
    async (req, reply) => {
      const user = await requireUser(req, reply);
      if (!user) return;
      if (!(await requireWorkspaceAdmin(reply, req.params.workspaceId, user.id))) return;

      const sql = db();
      const result = await sql`
        DELETE FROM workspace_invites
        WHERE id = ${req.params.inviteId} AND workspace_id = ${req.params.workspaceId}
      `;
      if (result.count === 0) {
        return reply.code(404).send({ code: "NOT_FOUND", message: "Invite not found" });
      }
      return reply.send({ ok: true });
    },
  );

  app.post("/invites/redeem", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;

    const parsed = redeemInvite.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }

    const sql = db();
    const codeHash = hashToken(parsed.data.code);

    const inviteRows = await sql<
      Array<{
        id: string;
        workspace_id: string;
        email: string;
        role: string;
        expires_at: Date;
        redeemed_at: Date | null;
      }>
    >`
      SELECT id, workspace_id, email, role, expires_at, redeemed_at
      FROM workspace_invites
      WHERE code_hash = ${codeHash}
      LIMIT 1
    `;
    const invite = inviteRows[0];
    if (!invite) {
      return reply.code(404).send({ code: "NOT_FOUND", message: "Unknown invite code" });
    }
    if (invite.redeemed_at) {
      return reply.code(400).send({ code: "INVITE_ALREADY_REDEEMED", message: "Invite already used" });
    }
    if (invite.expires_at.getTime() < Date.now()) {
      return reply.code(400).send({ code: "INVITE_EXPIRED", message: "Invite expired" });
    }

    if (invite.email.toLowerCase() !== user.email.toLowerCase()) {
      return reply.code(403).send({
        code: "EMAIL_MISMATCH",
        message: "Invite was sent to a different email than your verified login.",
      });
    }

    const username = parsed.data.username ?? defaultUsername(user.email);

    try {
      const result = await sql.begin(async (tx) => {
        await tx`
          INSERT INTO workspace_members (workspace_id, user_id, role, username)
          VALUES (${invite.workspace_id}, ${user.id}, ${invite.role}, ${username})
        `;
        await tx`
          UPDATE workspace_invites
          SET redeemed_by_user_id = ${user.id}, redeemed_at = NOW()
          WHERE id = ${invite.id}
        `;
        const ws = await tx<Array<{ id: string; slug: string; name: string }>>`
          SELECT id, slug, name FROM workspaces WHERE id = ${invite.workspace_id}
        `;
        return ws[0]!;
      });
      return reply.send({ workspace: result, role: invite.role, username });
    } catch (err) {
      if (err instanceof Error && /unique/i.test(err.message)) {
        return reply.code(409).send({
          code: "CONFLICT",
          message: "Username already taken in this workspace, or you're already a member.",
        });
      }
      throw err;
    }
  });

  app.get<{ Params: { workspaceId: string } }>("/:workspaceId/members", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!(await requireWorkspaceMember(reply, req.params.workspaceId, user.id))) return;

    const sql = db();
    const rows = await sql`
      SELECT m.user_id, u.email, u.display_name, m.role, m.username, m.joined_at
      FROM workspace_members m
      JOIN users u ON u.id = m.user_id
      WHERE m.workspace_id = ${req.params.workspaceId}
      ORDER BY m.joined_at ASC
    `;
    return reply.send({ members: rows });
  });

  app.delete<{ Params: { workspaceId: string; userId: string } }>(
    "/:workspaceId/members/:userId",
    async (req, reply) => {
      const user = await requireUser(req, reply);
      if (!user) return;
      const acting = await requireWorkspaceAdmin(reply, req.params.workspaceId, user.id);
      if (!acting) return;

      if (req.params.userId === user.id) {
        return reply.code(400).send({ code: "INVALID_INPUT", message: "Use leave_workspace to remove yourself" });
      }

      const sql = db();
      const targetRows = await sql<Array<{ role: string }>>`
        SELECT role FROM workspace_members
        WHERE workspace_id = ${req.params.workspaceId} AND user_id = ${req.params.userId}
        LIMIT 1
      `;
      const target = targetRows[0];
      if (!target) {
        return reply.code(404).send({ code: "NOT_FOUND", message: "Member not found" });
      }
      if (target.role === "owner") {
        return reply.code(400).send({ code: "INVALID_INPUT", message: "Cannot remove the owner" });
      }
      if (target.role === "admin" && acting.role !== "owner") {
        return reply.code(403).send({ code: "FORBIDDEN", message: "Only the owner can remove an admin" });
      }

      await sql`
        DELETE FROM workspace_members
        WHERE workspace_id = ${req.params.workspaceId} AND user_id = ${req.params.userId}
      `;
      return reply.send({ ok: true });
    },
  );

  app.post<{ Params: { workspaceId: string } }>("/:workspaceId/transfer-ownership", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!(await requireWorkspaceOwner(reply, req.params.workspaceId, user.id))) return;

    const parsed = transferOwnership.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }
    if (parsed.data.new_owner_user_id === user.id) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: "You're already the owner" });
    }

    const sql = db();
    const targetRows = await sql<Array<{ user_id: string }>>`
      SELECT user_id FROM workspace_members
      WHERE workspace_id = ${req.params.workspaceId} AND user_id = ${parsed.data.new_owner_user_id}
      LIMIT 1
    `;
    if (!targetRows[0]) {
      return reply.code(404).send({ code: "NOT_FOUND", message: "Target user is not a member" });
    }

    await sql.begin(async (tx) => {
      await tx`
        UPDATE workspace_members SET role = 'admin'
        WHERE workspace_id = ${req.params.workspaceId} AND user_id = ${user.id}
      `;
      await tx`
        UPDATE workspace_members SET role = 'owner'
        WHERE workspace_id = ${req.params.workspaceId} AND user_id = ${parsed.data.new_owner_user_id}
      `;
      await tx`
        UPDATE workspaces SET owner_user_id = ${parsed.data.new_owner_user_id} WHERE id = ${req.params.workspaceId}
      `;
    });
    return reply.send({ ok: true });
  });
};
