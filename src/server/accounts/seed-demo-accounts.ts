import { open, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { createDemoRoster } from "./demo-roster.js";

export async function seedDemoAccounts(accountPath: string, password: string): Promise<void> {
  if (!password) throw new Error("DEMO_INITIAL_PASSWORD must not be empty.");
  const accounts = await createDemoRoster(password);
  const serialized = `${JSON.stringify(accounts, null, 2)}\n`;
  await mkdir(dirname(accountPath), { recursive: true });

  let file;
  try {
    file = await open(accountPath, "wx", 0o600);
  } catch (error) {
    if (isAlreadyExists(error)) {
      throw new Error("data/accounts.json already exists; the demo seeder never overwrites it.");
    }
    throw error;
  }

  try {
    await file.writeFile(serialized, "utf8");
  } catch (error) {
    await file.close();
    const { unlink } = await import("node:fs/promises");
    await unlink(accountPath).catch(() => undefined);
    throw error;
  }
  await file.close();
}

function isAlreadyExists(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST";
}

