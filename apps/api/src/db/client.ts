import postgres from "postgres";
import { loadConfig } from "../config.js";

let cached: ReturnType<typeof postgres> | null = null;

export function db(): ReturnType<typeof postgres> {
  if (cached) return cached;
  const config = loadConfig();
  cached = postgres(config.DATABASE_URL, {
    max: 10,
    idle_timeout: 30,
    connect_timeout: 10,
    transform: { undefined: null },
  });
  return cached;
}
