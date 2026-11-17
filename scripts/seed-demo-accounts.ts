import dotenv from "dotenv";
import { resolve } from "node:path";
import { seedDemoAccounts } from "../src/server/accounts/seed-demo-accounts.js";

dotenv.config({ path: ".env.local" });

async function main(): Promise<void> {
  const password = process.env.DEMO_INITIAL_PASSWORD;
  if (!password) {
    throw new Error("Set DEMO_INITIAL_PASSWORD in .env.local before seeding.");
  }

  await seedDemoAccounts(resolve(process.cwd(), "data", "accounts.json"), password);
  console.info("Created data/accounts.json with five hashed synthetic accounts.");
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown seeding error";
  console.error(message);
  process.exitCode = 1;
});

