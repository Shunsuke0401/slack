import { Redis } from "ioredis";
import { loadConfig } from "../config.js";

let publisher: Redis | null = null;

export function redis(): Redis {
  if (publisher) return publisher;
  const config = loadConfig();
  const url = config.REDIS_URL ?? "redis://localhost:6379";
  publisher = new Redis(url, { maxRetriesPerRequest: null });
  publisher.on("error", (err: Error) => {
    console.error("[redis] error:", err.message);
  });
  return publisher;
}

export function userChannel(userId: string): string {
  return `user:${userId}:messages`;
}

export interface MessageNotification {
  kind: "message";
  channel_id: string;
  workspace_id: string;
  message_id: string;
  author_user_id: string;
  text: string;
  created_at: string;
}

export async function publishToUsers(userIds: string[], payload: MessageNotification): Promise<void> {
  if (userIds.length === 0) return;
  const r = redis();
  const body = JSON.stringify(payload);
  await Promise.all(userIds.map((id) => r.publish(userChannel(id), body)));
}

export async function waitForUserMessage(userId: string, timeoutMs: number): Promise<MessageNotification | null> {
  const config = loadConfig();
  const url = config.REDIS_URL ?? "redis://localhost:6379";
  const sub = new Redis(url, { maxRetriesPerRequest: null });
  try {
    return await new Promise<MessageNotification | null>((resolve) => {
      const timer = setTimeout(() => {
        resolve(null);
      }, timeoutMs);
      sub.subscribe(userChannel(userId)).catch((err: Error) => {
        clearTimeout(timer);
        console.error("[redis] subscribe failed:", err.message);
        resolve(null);
      });
      sub.on("message", (_channel: string, message: string) => {
        clearTimeout(timer);
        try {
          resolve(JSON.parse(message) as MessageNotification);
        } catch {
          resolve(null);
        }
      });
    });
  } finally {
    sub.disconnect();
  }
}
