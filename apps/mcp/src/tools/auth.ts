import { callApi } from "../api-client.js";
import type { ToolDefinition } from "./types.js";
import { errorResult, textResult } from "./types.js";

interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}

interface DeviceTokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: "Bearer";
  expires_in: number;
}

interface WhoAmIResponse {
  user_id: string;
  email: string;
  display_name: string;
  workspaces: Array<{ id: string; name: string; slug: string; role: string; username: string }>;
}

export const AUTH_TOOLS: ToolDefinition[] = [
  {
    name: "login",
    description:
      "Begin device-code login. Returns a URL + user code; tell the user to open the URL and sign in with Google or Microsoft. After they finish, call complete_login with the device_code returned here.",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      const res = await callApi<DeviceCodeResponse>({ method: "POST", path: "/oauth/device/code" });
      if (!res.ok) return errorResult(`login failed: ${JSON.stringify(res.data)}`);
      const data = res.data as DeviceCodeResponse;
      const text = [
        "To finish logging in:",
        `1. Open ${data.verification_uri_complete}`,
        `2. Sign in with Google or Microsoft.`,
        `3. Then call \`complete_login\` with device_code = ${data.device_code}`,
        "",
        `(The code expires in ${Math.round(data.expires_in / 60)} minutes.)`,
      ].join("\n");
      return textResult(text, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "complete_login",
    description:
      "Finish device-code login. Call after the user has completed sign-in in the browser. Returns a bearer token to add to the MCP server's Authorization header.",
    inputSchema: {
      type: "object",
      properties: { device_code: { type: "string", description: "The device_code returned by login." } },
      required: ["device_code"],
    },
    handler: async (args) => {
      const deviceCode = typeof args.device_code === "string" ? args.device_code : "";
      if (!deviceCode) return errorResult("device_code is required");

      const res = await callApi<DeviceTokenResponse>({
        method: "POST",
        path: "/oauth/device/token",
        body: { device_code: deviceCode },
        allowPending: true,
      });

      if (res.status === 202) {
        return textResult("Still waiting for you to complete sign-in. Try `complete_login` again in a few seconds.");
      }
      if (!res.ok) return errorResult(`complete_login failed: ${JSON.stringify(res.data)}`);

      const data = res.data as DeviceTokenResponse;
      const text = [
        "Logged in.",
        "",
        "Add this bearer token to your MCP client's Authorization header for this server, then reconnect:",
        "",
        `  Authorization: Bearer ${data.access_token}`,
        "",
        "Once reconnected, all subsequent tool calls will be authenticated as you.",
      ].join("\n");
      return textResult(text, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "whoami",
    description: "Return the authenticated user and the workspaces they belong to.",
    inputSchema: { type: "object", properties: {} },
    handler: async (_args, ctx) => {
      const res = await callApi<WhoAmIResponse>({ method: "GET", path: "/v1/me/", authHeader: ctx.authHeader });
      if (!res.ok) return errorResult(`whoami failed: ${JSON.stringify(res.data)}`);
      const data = res.data as WhoAmIResponse;
      const text = [
        `Signed in as ${data.email} (${data.display_name || "no display name"}).`,
        data.workspaces.length === 0
          ? "You don't belong to any workspaces yet."
          : `Workspaces:\n${data.workspaces.map((w) => `  - ${w.name} (${w.slug}) — ${w.role} as @${w.username}`).join("\n")}`,
      ].join("\n");
      return textResult(text, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "logout",
    description: "Revoke the current bearer token.",
    inputSchema: { type: "object", properties: {} },
    handler: async (_args, ctx) => {
      const res = await callApi<{ ok: boolean }>({ method: "POST", path: "/v1/me/logout", authHeader: ctx.authHeader });
      if (!res.ok) return errorResult(`logout failed: ${JSON.stringify(res.data)}`);
      return textResult("Logged out. Remove the bearer token from your MCP client config.");
    },
  },
  {
    name: "set_display_name",
    description: "Update your account-level display name (shown to teammates across all workspaces).",
    inputSchema: {
      type: "object",
      properties: { display_name: { type: "string", maxLength: 80 } },
      required: ["display_name"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "PUT",
        path: "/v1/me/display-name",
        body: { display_name: args.display_name },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`set_display_name failed: ${JSON.stringify(res.data)}`);
      return textResult(`Display name updated to ${args.display_name}.`);
    },
  },
  {
    name: "set_username",
    description: "Pick or change your @handle within a specific workspace. Used for @mentions.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", format: "uuid" },
        username: { type: "string", description: "Lowercase alphanumeric or _.- (1-31 chars)" },
      },
      required: ["workspace_id", "username"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "PUT",
        path: "/v1/me/username",
        body: { workspace_id: args.workspace_id, username: args.username },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`set_username failed: ${JSON.stringify(res.data)}`);
      return textResult(`Username set to @${args.username} in this workspace.`);
    },
  },
  {
    name: "set_notification_webhook",
    description:
      "Register a URL to receive POST notifications when you're @mentioned or DM'd. Useful for piping alerts into your own Slack, Telegram, or Discord while you stay in your AI client.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", format: "uri" },
        events: {
          type: "array",
          items: { type: "string", enum: ["mention", "dm"] },
          description: "Subset of events to notify about. Defaults to both.",
        },
      },
      required: ["url"],
    },
    handler: async (args, ctx) => {
      const res = await callApi<{ ok: boolean; url: string; events: string[] }>({
        method: "PUT",
        path: "/v1/webhooks/notification",
        body: { url: args.url, events: args.events },
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`set_notification_webhook failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { url: string; events: string[] };
      return textResult(`Notification webhook set: ${data.url} (events: ${data.events.join(", ")})`);
    },
  },
  {
    name: "get_notification_webhook",
    description: "Show the currently registered notification webhook (if any).",
    inputSchema: { type: "object", properties: {} },
    handler: async (_args, ctx) => {
      const res = await callApi<{ active: boolean; url?: string; events?: string[] }>({
        method: "GET",
        path: "/v1/webhooks/notification",
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`get_notification_webhook failed: ${JSON.stringify(res.data)}`);
      const data = res.data as { active: boolean; url?: string; events?: string[] };
      if (!data.active) return textResult("No notification webhook is configured.");
      return textResult(`Webhook: ${data.url} (events: ${data.events?.join(", ") ?? "none"})`, data as unknown as Record<string, unknown>);
    },
  },
  {
    name: "unset_notification_webhook",
    description: "Disable the currently registered notification webhook.",
    inputSchema: { type: "object", properties: {} },
    handler: async (_args, ctx) => {
      const res = await callApi<{ ok: boolean }>({
        method: "DELETE",
        path: "/v1/webhooks/notification",
        authHeader: ctx.authHeader,
      });
      if (!res.ok) return errorResult(`unset_notification_webhook failed: ${JSON.stringify(res.data)}`);
      return textResult("Notification webhook disabled.");
    },
  },
];

export function registerAuthTools(): ToolDefinition[] {
  return AUTH_TOOLS;
}
