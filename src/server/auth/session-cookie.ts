export const COOKIE_PREFIX = "auth_session_";

export const PAGE_ID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export type CookieSelection =
  | { status: "selected"; sessionId: string }
  | { status: "missing" }
  | { status: "invalid" };

export function isCanonicalPageId(value: unknown): value is string {
  return typeof value === "string" && PAGE_ID_PATTERN.test(value);
}

export function cookieNameForPage(pageId: string): string {
  return `${COOKIE_PREFIX}${pageId}`;
}

export function selectPageSessionCookie(
  cookieHeader: string | undefined,
  pageId: string,
): CookieSelection {
  if (!cookieHeader) return { status: "missing" };

  const targetName = cookieNameForPage(pageId);
  const matches: string[] = [];
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    if (name === targetName) matches.push(part.slice(separator + 1).trim());
  }

  if (matches.length === 0) return { status: "missing" };
  if (matches.length !== 1 || matches[0] === "") return { status: "invalid" };

  let sessionId: string;
  try {
    sessionId = decodeURIComponent(matches[0]);
  } catch {
    return { status: "invalid" };
  }
  if (!/^[A-Za-z0-9_-]{32,}$/.test(sessionId)) return { status: "invalid" };
  return { status: "selected", sessionId };
}

