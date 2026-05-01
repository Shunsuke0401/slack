import Fastify from "fastify";
import sensible from "@fastify/sensible";
import cors from "@fastify/cors";

import { loadConfig } from "./config.js";
import { authRoutes } from "./routes/auth/device.js";
import { meRoutes } from "./routes/auth/me.js";
import { oauthRoutes } from "./routes/oauth/index.js";
import { workspaceRoutes } from "./routes/workspaces.js";
import { channelRoutes } from "./routes/channels.js";
import { messageRoutes } from "./routes/messages.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { startDeliveryWorker } from "./lib/notifications.js";

const config = loadConfig();

const app = Fastify({ logger: { level: config.LOG_LEVEL } });

await app.register(sensible);
await app.register(cors, { origin: true, credentials: true });

app.get("/healthz", async () => ({ ok: true }));

await app.register(authRoutes, { prefix: "/oauth/device" });
await app.register(oauthRoutes, { prefix: "/oauth" });
await app.register(meRoutes, { prefix: "/v1/me" });
await app.register(workspaceRoutes, { prefix: "/v1/workspaces" });
await app.register(channelRoutes, { prefix: "/v1/channels" });
await app.register(messageRoutes, { prefix: "/v1/messages" });
await app.register(webhookRoutes, { prefix: "/v1/webhooks" });

const worker = startDeliveryWorker({
  logger: {
    info: (msg: unknown, ...rest: unknown[]) => app.log.info({ rest }, String(msg)),
    error: (msg: unknown, ...rest: unknown[]) => app.log.error({ rest }, String(msg)),
  },
});

const shutdown = async (signal: string) => {
  app.log.info(`received ${signal}, shutting down`);
  worker.stop();
  await app.close();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

app.listen({ port: config.PORT, host: config.HOST }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
