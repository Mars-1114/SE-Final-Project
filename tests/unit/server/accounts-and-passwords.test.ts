import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { AccountStore, validateAccountRecords } from "../../../src/server/accounts/account-store.js";
import { createDemoRoster, DEMO_ACCOUNT_IDS } from "../../../src/server/accounts/demo-roster.js";
import { seedDemoAccounts } from "../../../src/server/accounts/seed-demo-accounts.js";
import { createPasswordHash, isSupportedPasswordHash, verifyPassword } from "../../../src/server/auth/password-hasher.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("password hashing and fixed account data", () => {
  it("uses tagged Argon2id hashes, distinct salts, and fixed-time verification", async () => {
    const password = randomBytes(24).toString("base64url");
    const first = await createPasswordHash(password);
    const second = await createPasswordHash(password);
    expect(first).toMatch(/^argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(first).not.toBe(second);
    expect(isSupportedPasswordHash(first)).toBe(true);
    expect(await verifyPassword(password, first)).toBe(true);
    expect(await verifyPassword(randomBytes(24).toString("base64url"), first)).toBe(false);
    expect(isSupportedPasswordHash("argon2id$malformed")).toBe(false);
  });

  it("creates the five fixed synthetic identities with independently salted hashes", async () => {
    const password = randomBytes(24).toString("base64url");
    const roster = await createDemoRoster(password);
    expect(roster.map(({ id }) => id)).toEqual(["T001", "S001", "S002", "S003", "S004"]);
    expect(roster.filter(({ role }) => role === "teacher")).toHaveLength(1);
    expect(roster.filter(({ groupId }) => groupId === "G01")).toHaveLength(2);
    expect(roster.filter(({ groupId }) => groupId === "G02")).toHaveLength(2);
    expect(new Set(roster.map(({ passwordHash }) => passwordHash.split("$")[3])).size).toBe(5);
    expect(JSON.stringify(roster)).not.toContain(password);
    expect(DEMO_ACCOUNT_IDS).toEqual(["T001", "S001", "S002", "S003", "S004"]);
  });

  it("seeds a JSON file once and leaves it intact across repeated loads", async () => {
    const directory = await mkdtemp(join(tmpdir(), "auth-seed-"));
    temporaryDirectories.push(directory);
    const path = join(directory, "accounts.json");
    const password = randomBytes(24).toString("base64url");

    await seedDemoAccounts(path, password);
    const savedText = await readFile(path, "utf8");
    const firstLoad = await AccountStore.load(path);
    const secondLoad = await AccountStore.load(path);
    expect(firstLoad.listServerRecords().map(({ id }) => id)).toEqual(DEMO_ACCOUNT_IDS);
    expect(secondLoad.listServerRecords()).toHaveLength(5);
    expect(savedText).not.toContain(password);
    await expect(seedDemoAccounts(path, randomBytes(24).toString("base64url"))).rejects.toThrow(/never overwrites/);
    expect(await readFile(path, "utf8")).toBe(savedText);
  });

  it("rejects duplicate IDs, unsupported roles, and invalid group assignments", async () => {
    const roster = await createDemoRoster(randomBytes(24).toString("base64url"));
    expect(() => validateAccountRecords([roster[0], ...roster])).toThrow(/exactly five/);
    expect(() => validateAccountRecords(roster.map((account, index) => index === 0 ? { ...account, role: "admin" } : account))).toThrow(/unsupported role/);
    expect(() => validateAccountRecords(roster.map((account) => account.id === "S001" ? { ...account, groupId: null } : account))).toThrow(/must have a group ID/);
  });
});

