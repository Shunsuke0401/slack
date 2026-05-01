import Fastify from "fastify";
import { loadConfig } from "./config.js";
import { registerAuthTools } from "./tools/auth.js";
import { registerWorkspaceTools } from "./tools/workspaces.js";
import { registerChannelTools } from "./tools/channels.js";
import { registerMessageTools } from "./tools/messages.js";
import type { ToolDefinition } from "./tools/types.js";

const config = loadConfig();

const allTools: ToolDefinition[] = [
  ...registerAuthTools(),
  ...registerWorkspaceTools(),
  ...registerChannelTools(),
  ...registerMessageTools(),
];

const toolsByName = new Map(allTools.map((t) => [t.name, t]));

const app = Fastify({ logger: { level: config.LOG_LEVEL } });

app.get("/healthz", async () => ({ ok: true }));

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

const SERVER_INFO = { name: "ai-slack", version: "0.0.0" };
const PROTOCOL_VERSION = "2024-11-05";

app.post("/mcp", async (req, reply) => {
  const body = req.body as JsonRpcRequest | null;
  if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return reply.code(400).send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid JSON-RPC request" },
    });
  }

  const id = body.id ?? null;
  const authHeader = req.headers.authorization;

  const respond = (result: unknown) => reply.send({ jsonrpc: "2.0", id, result });
  const fail = (code: number, message: string, data?: unknown) =>
    reply.send({ jsonrpc: "2.0", id, error: { code, message, data } });

  switch (body.method) {
    case "initialize":
      return respond({
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
      });

    case "notifications/initialized":
      return reply.code(204).send();

    case "tools/list":
      return respond({
        tools: allTools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      });

    case "tools/call": {
      const params = body.params as { name?: unknown; arguments?: unknown } | undefined;
      const name = typeof params?.name === "string" ? params.name : "";
      const args = (params?.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {}) as Record<string, unknown>;

      const tool = toolsByName.get(name);
      if (!tool) return fail(-32601, `Unknown tool: ${name}`);

      try {
        const result = await tool.handler(args, { authHeader });
        return respond(result);
      } catch (err) {
        app.log.error({ err, tool: name }, "tool handler threw");
        return fail(-32000, err instanceof Error ? err.message : "tool failed");
      }
    }

    case "ping":
      return respond({});

    default:
      return fail(-32601, `Method not found: ${body.method}`);
  }
});

app.listen({ port: config.PORT, host: config.HOST }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
