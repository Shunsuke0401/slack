import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import postgres from "postgres";
import { loadConfig } from "../config.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  const config = loadConfig();
  const sql = postgres(config.DATABASE_URL, { max: 1 });
  const schemaPath = join(__dirname, "schema.sql");
  const schema = await readFile(schemaPath, "utf8");

  console.log(`Applying schema from ${schemaPath} ...`);
  await sql.unsafe(schema);
  console.log("Schema applied.");
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
