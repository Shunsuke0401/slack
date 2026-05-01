import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import { requireUser, requireWorkspaceMember } from "../../lib/auth.js";
import { hashToken } from "../../lib/tokens.js";

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_.-]{0,30})$/;

const setDisplayName = z.object({ display_name: z.string().min(1).max(80) });
const setUsername = z.object({
  workspace_id: z.string().uuid(),
  username: z.string().regex(USERNAME_RE, "username must be 1-31 chars, lowercase alphanumeric or _.-"),
});

export const meRoutes: FastifyPluginAsync = async (app) => {
  app.get("/", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;

    const sql = db();
    const workspaces = await sql<Array<{ id: string; name: string; slug: string; role: string; username: string }>>`
      SELECT w.id, w.name, w.slug, m.role, m.username
      FROM workspace_members m
      JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = ${user.id}
      ORDER BY w.created_at DESC
    `;

    return reply.send({
      user_id: user.id,
      email: user.email,
      display_name: user.display_name,
      workspaces,
    });
  });

  app.put("/display-name", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = setDisplayName.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }

    const sql = db();
    await sql`UPDATE users SET display_name = ${parsed.data.display_name} WHERE id = ${user.id}`;
    return reply.send({ ok: true });
  });

  app.put("/username", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = setUsername.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }
    if (!(await requireWorkspaceMember(reply, parsed.data.workspace_id, user.id))) return;

    const sql = db();
    try {
      await sql`
        UPDATE workspace_members
        SET username = ${parsed.data.username}
        WHERE workspace_id = ${parsed.data.workspace_id} AND user_id = ${user.id}
      `;
    } catch (err) {
      if (err instanceof Error && /unique/i.test(err.message)) {
        return reply.code(409).send({ code: "CONFLICT", message: "Username already taken in this workspace" });
      }
      throw err;
    }
    return reply.send({ ok: true });
  });

  app.post("/logout", async (req, reply) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return reply.code(401).send({ code: "UNAUTHENTICATED", message: "Missing Bearer token" });
    }
    const token = header.slice("Bearer ".length).trim();

    const sql = db();
    await sql`UPDATE sessions SET revoked_at = NOW() WHERE token_hash = ${hashToken(token)} AND revoked_at IS NULL`;
    return reply.send({ ok: true });
  });
};
