import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./server/schema.js",
  dbCredentials: { url: process.env.DATABASE_URL },
  strict: true,
  verbose: true
});
