import { callApi } from "../api-client.js";
import type { ToolDefinition } from "./types.js";
import { errorResult, textResult } from "./types.js";

interface Message {
  id: string;
  channel_id: string;
  author_user_id: string;
  text: string;
  created_at: string;
  mentions?: string[];
}

interface UnreadChannel {
  channel_id: string;
  channel_name: string;
  workspace_id: string;
  visibility: string;
  unread_count: number;
  latest_at: string | null;
  latest: Message | null;
}

function buildQuery(params: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

export const MESSAGE_TOOLS: ToolDefinition[] = [
  {
    name: "send_message",
    description:
      "Post a message to a channel. To mention someone, write @username in the text — mentions are auto-resolved against workspace members and trigger a webhook-out notification.",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", format: "uuid" },
        text: { type: "string", maxLength: 8000 },
      },
      required: ["channel_id", "text"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<Message>({
        method: "POST",
        path: "/v1/messages/",
        body: { channel_id: args.channel_id, text: args.text },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`send_message failed: ${JSON.stringify(res.data)}`);
      const data = res.data as Message;
      const mentionNote = data.mentions && data.mentions.length > 0 ? ` (mentioned ${data.mentions.length})` : "";
      return textResult(`Sent message ${data.id}${mentionNote}.`, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "send_dm",
    description: "Send a 1:1 DM. Auto-creates the DM channel if it doesn't exist.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", format: "uuid" },
        recipient_user_id: { type: "string", format: "uuid" },
        text: { type: "string", maxLength: 8000 },
      },
      required: ["workspace_id", "recipient_user_id", "text"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<Message & { channel_id: string }>({
        method: "POST",
        path: "/v1/messages/dm",
        body: {
          workspace_id: args.workspace_id,
          recipient_user_id: args.recipient_user_id,
          text: args.text,
        },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`send_dm failed: ${JSON.stringify(res.data)}`);
      const data = res.data as Message & { channel_id: string };
      return textResult(`Sent DM ${data.id} (channel ${data.channel_id}).`, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "list_messages",
    description: "List messages in a channel, newest first. Use before/after for pagination.",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", format: "uuid" },
        before: { type: "string", description: "message_id; return messages older than this." },
        after: { type: "string", description: "message_id; return messages newer than this." },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
      required: ["channel_id"],
    },
    handler: async (args, ctx) => {
      const qs = buildQuery({
        channel_id: args.channel_id,
        before: args.before,
        after: args.after,
        limit: args.limit,
      });
      const res = await callApi<{ messages: Message[] }>({
        method: "GET",
        path: `/v1/messages/${qs}`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`list_messages failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { messages: Message[] };
      const text = data.messages
        .map((m) => `[${m.created_at}] ${m.author_user_id}: ${m.text}`)
        .join("\n");
      return textResult(text || "(no messages)", data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "list_messages_since",
    description: "Return messages in a channel created strictly after a given timestamp (ISO 8601). Polling helper.",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", format: "uuid" },
        since_ts: { type: "string", description: "ISO 8601 timestamp." },
      },
      required: ["channel_id", "since_ts"],
    },
    handler: async (args, ctx) => {
      const qs = buildQuery({ channel_id: args.channel_id, since_ts: args.since_ts });
      const res = await callApi<{ messages: Message[] }>({
        method: "GET",
        path: `/v1/messages/since${qs}`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`list_messages_since failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { messages: Message[] };
      const text = data.messages
        .map((m) => `[${m.created_at}] ${m.author_user_id}: ${m.text}`)
        .join("\n");
      return textResult(text || "(no new messages)", data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "list_unread",
    description: "Unread counts and most recent message per channel/DM. Optionally scope to one workspace.",
    inputSchema: {
      type: "object",
      properties: { workspace_id: { type: "string", format: "uuid" } },
    },
    handler: async (args, ctx) => {
      const qs = buildQuery({ workspace_id: args.workspace_id });
      const res = await callApi<{ channels: UnreadChannel[] }>({
        method: "GET",
        path: `/v1/messages/unread${qs}`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`list_unread failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { channels: UnreadChannel[] };
      const lines = data.channels
        .filter((c) => c.unread_count > 0)
        .map((c) => `- #${c.channel_name}: ${c.unread_count} unread${c.latest ? ` — last: "${c.latest.text.slice(0, 80)}"` : ""}`);
      return textResult(lines.join("\n") || "Nothing unread.", data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "mark_read",
    description: "Mark a channel as read up to (and including) a given message id.",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", format: "uuid" },
        up_to_message_id: { type: "string", format: "uuid" },
      },
      required: ["channel_id", "up_to_message_id"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "POST",
        path: "/v1/messages/mark-read",
        body: { channel_id: args.channel_id, up_to_message_id: args.up_to_message_id },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`mark_read failed: ${JSON.stringify(res.data)}`);
      return textResult("Marked as read.");
    },
  },
  {
    name: "wait_for_messages",
    description:
      "Long-poll for new messages. Blocks up to timeout_seconds (default 30, max 60) and returns the first new message that arrives, or [] on timeout. Use this to wait for replies without busy-polling.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", format: "uuid", description: "Optional. Only return messages from this workspace." },
        timeout_seconds: { type: "integer", minimum: 1, maximum: 60 },
      },
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ messages: Array<Record<string, unknown>> }>({
        method: "POST",
        path: "/v1/messages/wait",
        body: { workspace_id: args.workspace_id, timeout_seconds: args.timeout_seconds },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`wait_for_messages failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { messages: Array<Record<string, unknown>> };
      if (data.messages.length === 0) return textResult("(no new messages within timeout)");
      return textResult(`Got ${data.messages.length} new message(s). See structured payload.`, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "search_messages",
    description: "Full-text search across messages in a workspace, restricted to channels you're a member of.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", format: "uuid" },
        query: { type: "string", maxLength: 200 },
        channel_id: { type: "string", format: "uuid" },
        from_user_id: { type: "string", format: "uuid" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
      required: ["workspace_id", "query"],
    },
    handler: async (args, ctx) => {
      const qs = buildQuery({
        workspace_id: args.workspace_id,
        query: args.query,
        channel_id: args.channel_id,
        from_user_id: args.from_user_id,
        limit: args.limit,
      });
      const res = await callApi<{ messages: Array<Message & { channel_name: string }> }>({
        method: "GET",
        path: `/v1/messages/search${qs}`,
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`search_messages failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { messages: Array<Message & { channel_name: string }> };
      const text = data.messages
        .map((m) => `[${m.created_at}] #${m.channel_name} ${m.author_user_id}: ${m.text}`)
        .join("\n");
      return textResult(text || "(no matches)", data as unknown as Record<string, unknown>);
    },
  },
];

export function registerMessageTools(): ToolDefinition[] {
  return MESSAGE_TOOLS;
}
