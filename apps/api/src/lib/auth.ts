import type { FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db/client.js";
import { hashToken } from "./tokens.js";

export interface AuthedUser {
  id: string;
  email: string;
  display_name: string;
}

export type WorkspaceRole = "owner" | "admin" | "member";
export type ChannelRole = "channel_admin" | "member";

export interface WorkspaceMembership {
  workspace_id: string;
  user_id: string;
  role: WorkspaceRole;
  username: string;
}

export interface ChannelMembership {
  channel_id: string;
  workspace_id: string;
  user_id: string;
  role: ChannelRole;
  channel_visibility: "public" | "private" | "dm";
  channel_archived: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthedUser;
  }
}

export async function requireUser(req: FastifyRequest, reply: FastifyReply): Promise<AuthedUser | undefined> {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    reply.code(401).send({ code: "UNAUTHENTICATED", message: "Missing Bearer token" });
    return undefined;
  }
  const token = header.slice("Bearer ".length).trim();
  const tokenHash = hashToken(token);

  const sql = db();
  const rows = await sql<Array<{ id: string; email: string; display_name: string; session_id: string }>>`
    SELECT u.id, u.email, u.display_name, s.id AS session_id
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${tokenHash}
      AND s.revoked_at IS NULL
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) {
    reply.code(401).send({ code: "UNAUTHENTICATED", message: "Invalid or revoked token" });
    return undefined;
  }

  await sql`UPDATE sessions SET last_used_at = NOW() WHERE id = ${row.session_id}`;

  const user: AuthedUser = { id: row.id, email: row.email, display_name: row.display_name };
  req.user = user;
  return user;
}

export async function requireWorkspaceMember(
  reply: FastifyReply,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceMembership | undefined> {
  const sql = db();
  const rows = await sql<Array<WorkspaceMembership>>`
    SELECT workspace_id, user_id, role, username
    FROM workspace_members
    WHERE workspace_id = ${workspaceId} AND user_id = ${userId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    reply.code(403).send({ code: "FORBIDDEN", message: "Not a member of this workspace" });
    return undefined;
  }
  return row;
}

export async function requireWorkspaceAdmin(
  reply: FastifyReply,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceMembership | undefined> {
  const member = await requireWorkspaceMember(reply, workspaceId, userId);
  if (!member) return undefined;
  if (member.role !== "owner" && member.role !== "admin") {
    reply.code(403).send({ code: "FORBIDDEN", message: "Workspace admin required" });
    return undefined;
  }
  return member;
}

export async function requireWorkspaceOwner(
  reply: FastifyReply,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceMembership | undefined> {
  const member = await requireWorkspaceMember(reply, workspaceId, userId);
  if (!member) return undefined;
  if (member.role !== "owner") {
    reply.code(403).send({ code: "FORBIDDEN", message: "Workspace owner required" });
    return undefined;
  }
  return member;
}

export async function requireChannelMember(
  reply: FastifyReply,
  channelId: string,
  userId: string,
): Promise<ChannelMembership | undefined> {
  const sql = db();
  const rows = await sql<
    Array<{
      channel_id: string;
      workspace_id: string;
      user_id: string;
      role: ChannelRole;
      visibility: "public" | "private" | "dm";
      archived_at: Date | null;
    }>
  >`
    SELECT cm.channel_id, c.workspace_id, cm.user_id, cm.role, c.visibility, c.archived_at
    FROM channel_members cm
    JOIN channels c ON c.id = cm.channel_id
    WHERE cm.channel_id = ${channelId} AND cm.user_id = ${userId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    reply.code(403).send({ code: "FORBIDDEN", message: "Not a member of this channel" });
    return undefined;
  }
  return {
    channel_id: row.channel_id,
    workspace_id: row.workspace_id,
    user_id: row.user_id,
    role: row.role,
    channel_visibility: row.visibility,
    channel_archived: row.archived_at !== null,
  };
}
