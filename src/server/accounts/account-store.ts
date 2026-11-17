import { readFile } from "node:fs/promises";
import type { AccountRecord, Role } from "../../shared/auth-contracts.js";
import { isSupportedPasswordHash } from "../auth/password-hasher.js";

function isRole(value: unknown): value is Role {
  return value === "teacher" || value === "student";
}

export class AccountStore {
  private readonly accountsById: Map<string, AccountRecord>;

  private constructor(accounts: AccountRecord[]) {
    this.accountsById = new Map(accounts.map((account) => [account.id, account]));
  }

  static async load(filePath: string): Promise<AccountStore> {
    let contents: string;
    try {
      contents = await readFile(filePath, "utf8");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown error";
      throw new Error(
        `Unable to read account data at ${filePath}. Run npm run seed:demo first. (${reason})`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(contents) as unknown;
    } catch {
      throw new Error("Account data is not valid JSON.");
    }

    return new AccountStore(validateAccountRecords(parsed));
  }

  static fromRecords(records: unknown): AccountStore {
    return new AccountStore(validateAccountRecords(records));
  }

  getById(id: string): AccountRecord | undefined {
    return this.accountsById.get(id);
  }

  listServerRecords(): AccountRecord[] {
    return [...this.accountsById.values()];
  }
}

export function validateAccountRecords(input: unknown): AccountRecord[] {
  if (!Array.isArray(input) || input.length !== 5) {
    throw new Error("Account data must contain exactly five records.");
  }

  const ids = new Set<string>();
  const studentsByGroup = new Map<string, number>();
  let teacherCount = 0;

  const accounts = input.map((candidate, index): AccountRecord => {
    if (!isRecord(candidate)) {
      throw new Error(`Account record ${index + 1} must be an object.`);
    }

    const { id, name, role, groupId, passwordHash } = candidate;
    if (typeof id !== "string" || id.trim() === "" || ids.has(id)) {
      throw new Error(`Account record ${index + 1} has a missing or duplicate ID.`);
    }
    if (typeof name !== "string" || name.trim() === "") {
      throw new Error(`Account ${id} has no display name.`);
    }
    if (!isRole(role)) {
      throw new Error(`Account ${id} has an unsupported role.`);
    }
    if (typeof passwordHash !== "string" || !isSupportedPasswordHash(passwordHash)) {
      throw new Error(`Account ${id} has an invalid Argon2id password hash.`);
    }

    ids.add(id);
    if (role === "teacher") {
      teacherCount += 1;
      if (groupId !== null) {
        throw new Error(`Teacher account ${id} must have a null group ID.`);
      }
      return { id, name, role, groupId: null, passwordHash };
    }

    if (typeof groupId !== "string" || groupId.trim() === "") {
      throw new Error(`Student account ${id} must have a group ID.`);
    }
    studentsByGroup.set(groupId, (studentsByGroup.get(groupId) ?? 0) + 1);
    return { id, name, role, groupId, passwordHash };
  });

  if (teacherCount !== 1) {
    throw new Error("Account data must contain exactly one teacher.");
  }
  if (
    studentsByGroup.size !== 2 ||
    [...studentsByGroup.values()].some((count) => count !== 2)
  ) {
    throw new Error("Account data must contain two student groups with two students each.");
  }

  return accounts;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

