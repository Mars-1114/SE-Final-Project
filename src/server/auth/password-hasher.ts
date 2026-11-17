import { argon2, randomBytes, timingSafeEqual } from "node:crypto";

export const ARGON2ID_PARAMETERS = {
  memory: 19 * 1024,
  passes: 2,
  parallelism: 1,
  tagLength: 32,
  saltLength: 16,
} as const;

interface ParsedHash {
  salt: Buffer;
  digest: Buffer;
}

export async function createPasswordHash(password: string): Promise<string> {
  const salt = randomBytes(ARGON2ID_PARAMETERS.saltLength);
  const digest = await derive(password, salt);
  return [
    "argon2id",
    "v=19",
    `m=${ARGON2ID_PARAMETERS.memory},t=${ARGON2ID_PARAMETERS.passes},p=${ARGON2ID_PARAMETERS.parallelism}`,
    salt.toString("base64url"),
    digest.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  const parsed = parseHash(encodedHash);
  if (!parsed) return false;

  const actual = await derive(password, parsed.salt);
  return actual.length === parsed.digest.length && timingSafeEqual(actual, parsed.digest);
}

export function isSupportedPasswordHash(encodedHash: string): boolean {
  return parseHash(encodedHash) !== null;
}

function parseHash(encodedHash: string): ParsedHash | null {
  const match = /^argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/.exec(
    encodedHash,
  );
  if (!match) return null;

  const [, memory, passes, parallelism, saltText, digestText] = match;
  if (
    Number(memory) !== ARGON2ID_PARAMETERS.memory ||
    Number(passes) !== ARGON2ID_PARAMETERS.passes ||
    Number(parallelism) !== ARGON2ID_PARAMETERS.parallelism
  ) {
    return null;
  }

  const salt = Buffer.from(saltText, "base64url");
  const digest = Buffer.from(digestText, "base64url");
  if (
    salt.length !== ARGON2ID_PARAMETERS.saltLength ||
    digest.length !== ARGON2ID_PARAMETERS.tagLength
  ) {
    return null;
  }

  return { salt, digest };
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      "argon2id",
      {
        message: Buffer.from(password, "utf8"),
        nonce: salt,
        memory: ARGON2ID_PARAMETERS.memory,
        passes: ARGON2ID_PARAMETERS.passes,
        parallelism: ARGON2ID_PARAMETERS.parallelism,
        tagLength: ARGON2ID_PARAMETERS.tagLength,
      },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      },
    );
  });
}

