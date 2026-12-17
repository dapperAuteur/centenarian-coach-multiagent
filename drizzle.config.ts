// drizzle.config.ts
// `pnpm db:generate` only reads the schema (no DB connection needed).
// `pnpm db:migrate` connects via STORAGE_DATABASE_URL (Neon). The PRD names
// this DATABASE_URL; the actual Neon-via-Vercel var is STORAGE_DATABASE_URL,
// so both are accepted.
// `pnpm db:migrate:prod` (and the CI job .github/workflows/migrate-production.yml)
// sets DRIZZLE_AMBIENT_ENV=1: then only STORAGE_DATABASE_URL_UNPOOLED from the
// environment counts (the Neon direct string; CI maps the NEON_DIRECT_URL secret
// onto it), no env file is read, and a forgotten export fails instead of
// migrating whatever `.env.local` points at. See docs/01-operations.md.

import { defineConfig } from "drizzle-kit";

const ambientOnly = process.env.DRIZZLE_AMBIENT_ENV === "1";

// Load .env.local so STORAGE_DATABASE_URL is available to `pnpm db:migrate`.
// process.loadEnvFile exists on Node 20.12+/22; guarded so a missing file or
// older runtime doesn't break `db:generate` (which needs no connection).
const loadEnvFile = (
  process as unknown as { loadEnvFile?: (path?: string) => void }
).loadEnvFile;
if (!ambientOnly) {
  try {
    loadEnvFile?.(".env.local");
  } catch {
    // .env.local absent: fine for db:generate.
  }
}

function migrationUrl(): string {
  if (ambientOnly) {
    const direct = process.env.STORAGE_DATABASE_URL_UNPOOLED;
    if (!direct) {
      throw new Error(
        "db:migrate:prod reads STORAGE_DATABASE_URL_UNPOOLED from the environment only. " +
          "Export the Neon direct string first; see docs/01-operations.md, Production migrations.",
      );
    }
    return direct;
  }
  return process.env.STORAGE_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
}

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: migrationUrl(),
  },
});
