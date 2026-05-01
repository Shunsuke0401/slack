import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import { generateDeviceCode, generateUserCode } from "../../lib/codes.js";
import { generateToken, hashToken } from "../../lib/tokens.js";
import { loadConfig } from "../../config.js";

const DEVICE_CODE_TTL_SECONDS = 600; // 10 min
const POLL_INTERVAL_SECONDS = 2;

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post("/code", async (_req, reply) => {
    const config = loadConfig();
    const sql = db();

    const deviceCode = generateDeviceCode();
    const userCode = generateUserCode();
    const expiresAt = new Date(Date.now() + DEVICE_CODE_TTL_SECONDS * 1000);

    await sql`
      INSERT INTO oauth_devices (device_code, user_code, status, expires_at)
      VALUES (${deviceCode}, ${userCode}, 'pending', ${expiresAt})
    `;

    const verificationUri = `${config.WEB_BASE_URL}/activate`;
    const verificationUriComplete = `${verificationUri}?code=${encodeURIComponent(userCode)}`;

    return reply.send({
      device_code: deviceCode,
      user_code: userCode,
      verification_uri: verificationUri,
      verification_uri_complete: verificationUriComplete,
      expires_in: DEVICE_CODE_TTL_SECONDS,
      interval: POLL_INTERVAL_SECONDS,
    });
  });

  const tokenRequest = z.object({ device_code: z.string().min(1) });

  app.post("/token", async (req, reply) => {
    const parsed = tokenRequest.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: "device_code required" });
    }

    const sql = db();
    const rows = await sql<Array<{ user_id: string | null; status: string; expires_at: Date }>>`
      SELECT user_id, status, expires_at
      FROM oauth_devices
      WHERE device_code = ${parsed.data.device_code}
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) {
      return reply.code(404).send({ code: "NOT_FOUND", message: "Unknown device_code" });
    }

    if (row.expires_at.getTime() < Date.now()) {
      return reply.code(400).send({ code: "DEVICE_CODE_EXPIRED", message: "Device code expired" });
    }

    if (row.status === "denied") {
      return reply.code(400).send({ code: "DEVICE_CODE_DENIED", message: "Device authorization denied" });
    }

    if (row.status !== "authorized" || !row.user_id) {
      return reply.code(202).send({ code: "DEVICE_CODE_PENDING", message: "Awaiting user authorization" });
    }

    const accessToken = generateToken();
    const refreshToken = generateToken();

    await sql`
      INSERT INTO sessions (user_id, token_hash, refresh_hash)
      VALUES (${row.user_id}, ${hashToken(accessToken)}, ${hashToken(refreshToken)})
    `;

    // One-time use: invalidate the device code so it can't be redeemed twice.
    await sql`UPDATE oauth_devices SET status = 'expired' WHERE device_code = ${parsed.data.device_code}`;

    return reply.send({
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "Bearer",
      expires_in: 60 * 60 * 24 * 30, // 30 days; refresh flow not yet implemented
    });
  });
};
