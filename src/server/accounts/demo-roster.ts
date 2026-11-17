import type { AccountRecord } from "../../shared/auth-contracts.js";
import { createPasswordHash } from "../auth/password-hasher.js";

const DEMO_IDENTITIES = [
  { id: "T001", name: "林老師（合成資料）", role: "teacher", groupId: null },
  { id: "S001", name: "學生甲（合成資料）", role: "student", groupId: "G01" },
  { id: "S002", name: "學生乙（合成資料）", role: "student", groupId: "G01" },
  { id: "S003", name: "學生丙（合成資料）", role: "student", groupId: "G02" },
  { id: "S004", name: "學生丁（合成資料）", role: "student", groupId: "G02" },
] as const;

export async function createDemoRoster(password: string): Promise<AccountRecord[]> {
  if (password.length === 0) throw new Error("DEMO_INITIAL_PASSWORD must not be empty.");
  if (password.length > 1024) throw new Error("DEMO_INITIAL_PASSWORD must be 1024 characters or fewer.");

  return Promise.all(
    DEMO_IDENTITIES.map(async (identity) => ({
      ...identity,
      passwordHash: await createPasswordHash(password),
    })),
  );
}

export const DEMO_ACCOUNT_IDS = DEMO_IDENTITIES.map(({ id }) => id);

