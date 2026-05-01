import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { db } from "../db/client.js";
import { requireUser } from "../lib/auth.js";

const setBody = z.object({
  url: z.string().url(),
  events: z.array(z.enum(["mention", "dm"])).optional(),
});

export const webhookRoutes: FastifyPluginAsync = async (app) => {
  app.put("/notification", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = setBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: parsed.error.message });
    }
    const events = parsed.data.events ?? ["mention", "dm"];

    const sql = db();
    await sql`
      INSERT INTO webhook_subscriptions (user_id, url, events, active, updated_at)
      VALUES (${user.id}, ${parsed.data.url}, ${events}, TRUE, NOW())
      ON CONFLICT (user_id) DO UPDATE
        SET url = EXCLUDED.url,
            events = EXCLUDED.events,
            active = TRUE,
            updated_at = NOW()
    `;
    return reply.send({ ok: true, url: parsed.data.url, events });
  });

  app.delete("/notification", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const sql = db();
    await sql`UPDATE webhook_subscriptions SET active = FALSE, updated_at = NOW() WHERE user_id = ${user.id}`;
    return reply.send({ ok: true });
  });

  app.get("/notification", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const sql = db();
    const rows = await sql<Array<{ url: string; events: string[]; active: boolean; updated_at: Date }>>`
      SELECT url, events, active, updated_at
      FROM webhook_subscriptions WHERE user_id = ${user.id} LIMIT 1
    `;
    if (!rows[0]) return reply.send({ active: false });
    return reply.send(rows[0]);
  });
};
