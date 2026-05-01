import type { FastifyPluginAsync } from "fastify";
import { googleRoutes } from "./google.js";
import { microsoftRoutes } from "./microsoft.js";

export const oauthRoutes: FastifyPluginAsync = async (app) => {
  await app.register(googleRoutes, { prefix: "/google" });
  await app.register(microsoftRoutes, { prefix: "/microsoft" });
};
