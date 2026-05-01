import { db } from "../db/client.js";

const MENTION_RE = /@([a-z0-9][a-z0-9_.-]{0,30})/gi;

export function extractUsernames(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(MENTION_RE)) {
    const handle = match[1];
    if (handle) seen.add(handle.toLowerCase());
  }
  return [...seen];
}

export async function resolveMentions(workspaceId: string, text: string): Promise<string[]> {
  const usernames = extractUsernames(text);
  if (usernames.length === 0) return [];

  const sql = db();
  const rows = await sql<Array<{ user_id: string }>>`
    SELECT user_id
    FROM workspace_members
    WHERE workspace_id = ${workspaceId}
      AND username = ANY(${usernames})
  `;
  return rows.map((r) => r.user_id);
}
