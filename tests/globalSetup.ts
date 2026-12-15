import { execSync } from "node:child_process";
import dotenv from "dotenv";

export function resolveTestDatabaseUrl(): string {
  dotenv.config();
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      "TEST_DATABASE_URL is not set in .env. Refusing to run tests without a dedicated test database.",
    );
  }
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\//, "");
  if (!dbName.endsWith("_test")) {
    throw new Error(
      `Refusing to run tests against database "${dbName}". Test database name must end with "_test".`,
    );
  }
  return url;
}

export default async function globalSetup() {
  const testDbUrl = resolveTestDatabaseUrl();
  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: testDbUrl,
      DIRECT_URL: testDbUrl,
    },
  });
}
