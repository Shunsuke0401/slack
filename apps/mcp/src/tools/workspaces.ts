import { callApi } from "../api-client.js";
import type { ToolDefinition } from "./types.js";
import { errorResult, textResult } from "./types.js";

interface Workspace {
  id: string;
  slug: string;
  name: string;
  owner_user_id: string;
  role?: string;
  username?: string;
}

interface InviteResponse {
  id: string;
  email: string;
  expires_at: string;
  code: string;
}

interface MemberRow {
  user_id: string;
  email: string;
  display_name: string;
  role: string;
  username: string;
  joined_at: string;
}

export const WORKSPACE_TOOLS: ToolDefinition[] = [
  {
    name: "create_workspace",
    description: "Create a new workspace. You become the owner. Pick a unique slug (1-40 chars, lowercase alphanumeric or hyphens).",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", maxLength: 100 },
        slug: { type: "string", description: "Unique workspace slug, e.g. 'acme'." },
        username: { type: "string", description: "Optional. Your @handle in this workspace. Defaults to email prefix." },
      },
      required: ["name", "slug"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<Workspace>({
        method: "POST",
        path: "/v1/workspaces/",
        body: { name: args.name, slug: args.slug, username: args.username },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`create_workspace failed: ${JSON.stringify(res.data)}`);
      const data = res.data as Workspace;
      return textResult(`Workspace ${data.name} (${data.slug}) created. id=${data.id}`, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "list_workspaces",
    description: "List the workspaces you belong to.",
    inputSchema: { type: "object", properties: {} },
    handler: async (_args, ctx) => {
      const res = await callApi<{ workspaces: Workspace[] }>({
        method: "GET",
        path: "/v1/workspaces/",
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`list_workspaces failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { workspaces: Workspace[] };
      const text =
        data.workspaces.length === 0
          ? "You don't belong to any workspaces yet."
          : data.workspaces.map((w) => `- ${w.name} (${w.slug}) — ${w.role ?? "?"} as @${w.username ?? "?"} [id ${w.id}]`).join("\n");
      return textResult(text, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "invite_member",
    description: "Invite someone to a workspace by email. They'll get an email with a join code; the redemption requires they sign in with the same email.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", format: "uuid" },
        email: { type: "string", format: "email" },
        role: { type: "string", enum: ["admin", "member"] },
      },
      required: ["workspace_id", "email"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<InviteResponse>({
        method: "POST",
        path: `/v1/workspaces/${args.workspace_id}/invites`,
        body: { email: args.email, role: args.role },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`invite_member failed: ${JSON.stringify(res.data)}`);
      const data = res.data as InviteResponse;
      return textResult(
        `Invite sent to ${data.email}. Code: ${data.code} (expires ${data.expires_at}). They redeem with redeem_invite.`,
        data as unknown as Record<string, unknown>,
      );
    },
  },
  {
    name: "list_invites",
    description: "List pending invites for a workspace (admin/owner only).",
    inputSchema: {
      type: "object",
      properties: { workspace_id: { type: "string", format: "uuid" } },
      required: ["workspace_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ invites: Array<{ id: string; email: string; role: string; expires_at: string }> }>({
        method: "GET",
        path: `/v1/workspaces/${args.workspace_id}/invites`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`list_invites failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { invites: Array<{ id: string; email: string; role: string; expires_at: string }> };
      const text =
        data.invites.length === 0
          ? "No pending invites."
          : data.invites.map((i) => `- ${i.email} (${i.role}) — expires ${i.expires_at} [id ${i.id}]`).join("\n");
      return textResult(text, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "revoke_invite",
    description: "Cancel a pending invite (admin/owner only).",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", format: "uuid" },
        invite_id: { type: "string", format: "uuid" },
      },
      required: ["workspace_id", "invite_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "DELETE",
        path: `/v1/workspaces/${args.workspace_id}/invites/${args.invite_id}`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`revoke_invite failed: ${JSON.stringify(res.data)}`);
      return textResult("Invite revoked.");
    },
  },
  {
    name: "redeem_invite",
    description:
      "Redeem an invite code. The email this invite was sent to must match your verified login email — otherwise it's rejected.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string" },
        username: { type: "string", description: "Optional. Your @handle in the new workspace; defaults to email prefix." },
      },
      required: ["code"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ workspace: Workspace; role: string; username: string }>({
        method: "POST",
        path: "/v1/workspaces/invites/redeem",
        body: { code: args.code, username: args.username },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`redeem_invite failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { workspace: Workspace; role: string; username: string };
      return textResult(
        `Joined ${data.workspace.name} (${data.workspace.slug}) as ${data.role} (@${data.username}).`,
        data as unknown as Record<string, unknown>,
      );
    },
  },
  {
    name: "list_members",
    description: "List all members of a workspace.",
    inputSchema: {
      type: "object",
      properties: { workspace_id: { type: "string", format: "uuid" } },
      required: ["workspace_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ members: MemberRow[] }>({
        method: "GET",
        path: `/v1/workspaces/${args.workspace_id}/members`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`list_members failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { members: MemberRow[] };
      const text = data.members
        .map((m) => `- ${m.email} (@${m.username}) — ${m.role} [id ${m.user_id}]`)
        .join("\n");
      return textResult(text || "(no members)", data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "remove_member",
    description: "Remove a member from a workspace (admin/owner only).",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", format: "uuid" },
        user_id: { type: "string", format: "uuid" },
      },
      required: ["workspace_id", "user_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "DELETE",
        path: `/v1/workspaces/${args.workspace_id}/members/${args.user_id}`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`remove_member failed: ${JSON.stringify(res.data)}`);
      return textResult("Member removed.");
    },
  },
  {
    name: "transfer_ownership",
    description: "Transfer workspace ownership to another member (current owner only). The current owner becomes an admin.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", format: "uuid" },
        new_owner_user_id: { type: "string", format: "uuid" },
      },
      required: ["workspace_id", "new_owner_user_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "POST",
        path: `/v1/workspaces/${args.workspace_id}/transfer-ownership`,
        body: { new_owner_user_id: args.new_owner_user_id },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`transfer_ownership failed: ${JSON.stringify(res.data)}`);
      return textResult("Ownership transferred.");
    },
  },
];

export function registerWorkspaceTools(): ToolDefinition[] {
  return WORKSPACE_TOOLS;
}
