import { callApi } from "../api-client.js";
import type { ToolDefinition } from "./types.js";
import { errorResult, textResult } from "./types.js";

interface Channel {
  id: string;
  workspace_id?: string;
  name: string;
  visibility: "public" | "private" | "dm";
  created_by: string;
  archived_at: string | null;
  is_member?: boolean;
}

interface ChannelMember {
  user_id: string;
  email: string;
  display_name: string;
  username: string;
  role: string;
  joined_at: string;
}

export const CHANNEL_TOOLS: ToolDefinition[] = [
  {
    name: "create_channel",
    description: "Create a public or private channel in a workspace. You become the channel admin.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", format: "uuid" },
        name: { type: "string", description: "Lowercase alphanumeric, _.- (1-40 chars)." },
        visibility: { type: "string", enum: ["public", "private"] },
      },
      required: ["workspace_id", "name", "visibility"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<Channel>({
        method: "POST",
        path: "/v1/channels/",
        body: { workspace_id: args.workspace_id, name: args.name, visibility: args.visibility },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`create_channel failed: ${JSON.stringify(res.data)}`);
      const data = res.data as Channel;
      return textResult(`Channel #${data.name} (${data.visibility}) created. id=${data.id}`, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "list_channels",
    description: "List public channels in a workspace plus private channels you're in. Excludes DMs.",
    inputSchema: {
      type: "object",
      properties: { workspace_id: { type: "string", format: "uuid" } },
      required: ["workspace_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ channels: Channel[] }>({
        method: "GET",
        path: `/v1/channels/?workspace_id=${encodeURIComponent(String(args.workspace_id))}`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`list_channels failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { channels: Channel[] };
      const text =
        data.channels.length === 0
          ? "(no channels)"
          : data.channels
              .map((c) => `- #${c.name} (${c.visibility}${c.is_member ? ", member" : ""}) [id ${c.id}]`)
              .join("\n");
      return textResult(text, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "join_channel",
    description: "Join a public channel.",
    inputSchema: {
      type: "object",
      properties: { channel_id: { type: "string", format: "uuid" } },
      required: ["channel_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "POST",
        path: `/v1/channels/${args.channel_id}/join`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`join_channel failed: ${JSON.stringify(res.data)}`);
      return textResult("Joined channel.");
    },
  },
  {
    name: "leave_channel",
    description: "Leave a channel.",
    inputSchema: {
      type: "object",
      properties: { channel_id: { type: "string", format: "uuid" } },
      required: ["channel_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "POST",
        path: `/v1/channels/${args.channel_id}/leave`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`leave_channel failed: ${JSON.stringify(res.data)}`);
      return textResult("Left channel.");
    },
  },
  {
    name: "add_to_channel",
    description: "Add a member to a channel. Required for private channels. Channel admin or workspace admin/owner only.",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", format: "uuid" },
        user_id: { type: "string", format: "uuid" },
      },
      required: ["channel_id", "user_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "POST",
        path: `/v1/channels/${args.channel_id}/members`,
        body: { user_id: args.user_id },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`add_to_channel failed: ${JSON.stringify(res.data)}`);
      return textResult("Member added to channel.");
    },
  },
  {
    name: "remove_from_channel",
    description: "Remove a member from a channel. Channel admin or workspace admin/owner only.",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", format: "uuid" },
        user_id: { type: "string", format: "uuid" },
      },
      required: ["channel_id", "user_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "DELETE",
        path: `/v1/channels/${args.channel_id}/members/${args.user_id}`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`remove_from_channel failed: ${JSON.stringify(res.data)}`);
      return textResult("Member removed from channel.");
    },
  },
  {
    name: "list_channel_members",
    description: "List members of a channel.",
    inputSchema: {
      type: "object",
      properties: { channel_id: { type: "string", format: "uuid" } },
      required: ["channel_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ members: ChannelMember[] }>({
        method: "GET",
        path: `/v1/channels/${args.channel_id}/members`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`list_channel_members failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { members: ChannelMember[] };
      const text = data.members
        .map((m) => `- ${m.email} (@${m.username}) — ${m.role}`)
        .join("\n");
      return textResult(text || "(no members)", data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "archive_channel",
    description: "Archive a channel (no further messages). Channel admin or workspace admin/owner only.",
    inputSchema: {
      type: "object",
      properties: { channel_id: { type: "string", format: "uuid" } },
      required: ["channel_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "POST",
        path: `/v1/channels/${args.channel_id}/archive`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`archive_channel failed: ${JSON.stringify(res.data)}`);
      return textResult("Channel archived.");
    },
  },
];

export function registerChannelTools(): ToolDefinition[] {
  return CHANNEL_TOOLS;
}
