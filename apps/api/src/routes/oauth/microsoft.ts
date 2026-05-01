import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import { buildAuthUrl, exchangeCodeForUser } from "../../lib/oauth/microsoft.js";
import { loadConfig } from "../../config.js";

const startQuery = z.object({ user_code: z.string().min(1) });
const callbackQuery = z.object({ code: z.string().min(1), state: z.string().min(1) });

export const microsoftRoutes: FastifyPluginAsync = async (app) => {
  app.get("/start", async (req, reply) => {
    const config = loadConfig();
    if (!config.MICROSOFT_CLIENT_ID || !config.MICROSOFT_CLIENT_SECRET) {
      return reply.code(503).send({
        code: "INTERNAL",
        message: "Microsoft sign-in is not configured on this server.",
      });
    }
    const parsed = startQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: "user_code required" });
    }
    return reply.redirect(buildAuthUrl(parsed.data.user_code));
  });

  app.get("/callback", async (req, reply) => {
    const config = loadConfig();
    if (!config.MICROSOFT_CLIENT_ID || !config.MICROSOFT_CLIENT_SECRET) {
      return reply.redirect(`${config.WEB_BASE_URL}/activate?error=oauth_failed`);
    }
    const parsed = callbackQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: "code and state required" });
    }

    const sql = db();
    const userCode = parsed.data.state;

    const deviceRows = await sql<Array<{ device_code: string; status: string; expires_at: Date }>>`
      SELECT device_code, status, expires_at
      FROM oauth_devices
      WHERE user_code = ${userCode}
      LIMIT 1
    `;
    const device = deviceRows[0];
    if (!device) return reply.redirect(`${config.WEB_BASE_URL}/activate?error=unknown_code`);
    if (device.status !== "pending") return reply.redirect(`${config.WEB_BASE_URL}/activate?error=already_used`);
    if (device.expires_at.getTime() < Date.now()) return reply.redirect(`${config.WEB_BASE_URL}/activate?error=expired`);

    let oauthUser;
    try {
      oauthUser = await exchangeCodeForUser(parsed.data.code);
    } catch (err) {
      app.log.error({ err }, "microsoft oauth exchange failed");
      return reply.redirect(`${config.WEB_BASE_URL}/activate?error=oauth_failed`);
    }

    const upserted = await sql<Array<{ id: string }>>`
      INSERT INTO users (email, oauth_provider, display_name)
      VALUES (${oauthUser.email}, 'microsoft', ${oauthUser.name ?? ""})
      ON CONFLICT (email) DO UPDATE
        SET display_name = COALESCE(NULLIF(EXCLUDED.display_name, ''), users.display_name)
      RETURNING id
    `;
    const userId = upserted[0]!.id;

    await sql`
      UPDATE oauth_devices
      SET status = 'authorized', user_id = ${userId}
      WHERE device_code = ${device.device_code}
    `;

    return reply.redirect(`${config.WEB_BASE_URL}/activate/success`);
  });
};
