// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../../../src/client/App";
import type { LockManagerLike } from "../../../src/client/auth/page-id";
import { PAGE_ID_STORAGE_KEY } from "../../../src/client/auth/page-id";
import { AUTH_MESSAGES } from "../../../src/shared/auth-contracts";

const PAGE_ID = "11111111-1111-4111-8111-111111111111";
const REGION_NAME = "課堂登入與介紹內容";
const TEACHER_IDENTITY = {
  accountId: "T001",
  name: "林老師（合成資料）",
  role: "teacher" as const,
  groupId: null,
};
const STUDENT_IDENTITY = {
  accountId: "S001",
  name: "學生甲（合成資料）",
  role: "student" as const,
  groupId: "G01",
};

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  Reflect.deleteProperty(navigator, "locks");
});

describe("TC-15 viewport content region", () => {
  it("keeps the local-login header badge visible in the narrow viewport layout", async () => {
    installLockManager(new ImmediateLockManager());
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    installFetch(async () => jsonResponse(401, { error: "未登入" }));

    render(<App />);

    const banner = await screen.findByRole("banner");
    const badge = screen.getByText("本機安全登入");
    expect(banner).toContainElement(badge);
    expect(badge).not.toHaveClass("hidden");
    expect(badge).toBeInTheDocument();
  });

  it("keeps login labels, controls, and empty-field errors accessible in the region", async () => {
    const user = userEvent.setup();
    installLockManager(new ImmediateLockManager());
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    installFetch(async () => jsonResponse(401, { error: "未登入" }));

    render(<App />);

    const region = await screen.findByRole("region", { name: REGION_NAME });
    expectFocusableRegion(region);
    expect(screen.getByText("一起學習")).toBeInTheDocument();
    expect(screen.getByLabelText("帳號 ID")).toBeInTheDocument();
    expect(screen.getByLabelText("密碼")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /登入課堂/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /登入課堂/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(AUTH_MESSAGES.emptyAccount);
    expect(region).toContainElement(screen.getByLabelText("帳號 ID"));
    expect(region).toContainElement(screen.getByLabelText("密碼"));
  });

  it("keeps the credential error and form controls accessible", async () => {
    const user = userEvent.setup();
    installLockManager(new ImmediateLockManager());
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    const fetchMock = installFetch(async (_input, init) =>
      init?.method === "POST"
        ? jsonResponse(401, { error: AUTH_MESSAGES.invalidCredentials })
        : jsonResponse(401, { error: "未登入" }),
    );

    render(<App />);

    const region = await screen.findByRole("region", { name: REGION_NAME });
    expectFocusableRegion(region);
    await user.type(screen.getByLabelText("帳號 ID"), "T001");
    await user.type(screen.getByLabelText("密碼"), randomBytes(16).toString("base64url"));
    await user.click(screen.getByRole("button", { name: /登入課堂/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(AUTH_MESSAGES.invalidCredentials);
    expect(region).toContainElement(screen.getByLabelText("帳號 ID"));
    expect(region).toContainElement(screen.getByLabelText("密碼"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the checking state inside the named focusable region", async () => {
    const locks = new DelayedLockManager();
    installLockManager(locks);
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    installFetch(async () => jsonResponse(200, { identity: TEACHER_IDENTITY }));
    installEventSource();

    render(<App />);

    const region = screen.getByRole("region", { name: REGION_NAME });
    expectFocusableRegion(region);
    expect(screen.getByRole("status")).toHaveTextContent("正在確認分頁登入狀態");
    await waitFor(() => expect(locks.hasPending).toBe(true));
    locks.grant();
    expect(await screen.findByText("教師工作區")).toBeInTheDocument();
  });

  it("keeps the blocked state and its recovery action accessible", async () => {
    installLockManager(new BusyLockManager());
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    installFetch(async () => jsonResponse(200, { identity: TEACHER_IDENTITY }));

    render(<App />);

    expect(await screen.findByRole("alert")).toHaveTextContent(AUTH_MESSAGES.pageIdentityUnavailable);
    const region = screen.getByRole("region", { name: REGION_NAME });
    expectFocusableRegion(region);
    expect(screen.getByRole("button", { name: "重新確認" })).toBeInTheDocument();
    expect(screen.getByText("一起學習")).toBeInTheDocument();
  });

  it.each([
    ["teacher", TEACHER_IDENTITY, "教師工作區", "老師 林老師（合成資料）"],
    ["student", STUDENT_IDENTITY, "學生工作區", "G01"],
  ] as const)("keeps the %s role view accessible in the region", async (_role, identity, heading, detail) => {
    installLockManager(new ImmediateLockManager());
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    installFetch(async () => jsonResponse(200, { identity }));
    installEventSource();

    render(<App />);

    expect(await screen.findByText(heading)).toBeInTheDocument();
    const region = screen.getByRole("region", { name: REGION_NAME });
    expectFocusableRegion(region);
    expect(region.firstElementChild).toHaveClass("h-full", "min-h-0");
    expect(region.firstElementChild).toHaveClass("grid-rows-[minmax(0,1fr)]");
    expect(region.querySelector("section.h-full.min-h-0")).toBeInTheDocument();
    expect(screen.getByText(detail)).toBeInTheDocument();
    expect(screen.getByText("課堂入口")).toBeInTheDocument();
  });
});

function expectFocusableRegion(region: HTMLElement): void {
  expect(region).toHaveAttribute("tabindex", "0");
  expect(region).toHaveClass("layout-scroll-region");
  const localLoginBadge = screen.getByText("本機安全登入");
  const shellBanner = screen.getAllByRole("banner").find((banner) => banner.contains(localLoginBadge));
  expect(shellBanner).toBeDefined();
  expect(localLoginBadge).not.toHaveClass("hidden");
  region.focus();
  expect(document.activeElement).toBe(region);
}

function installFetch(handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(handler);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function installLockManager(lockManager: LockManagerLike): void {
  Object.defineProperty(navigator, "locks", { configurable: true, value: lockManager });
}

function installEventSource(): void {
  class FakeEventSource {
    addEventListener(): void {}
    close(): void {}
  }
  vi.stubGlobal("EventSource", FakeEventSource);
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

class ImmediateLockManager implements LockManagerLike {
  request<T>(
    name: string,
    options: { mode: "exclusive"; ifAvailable: true },
    callback: (lock: { name: string; mode: string } | null) => T | Promise<T>,
  ): Promise<T> {
    return Promise.resolve(callback({ name, mode: options.mode }));
  }
}

class BusyLockManager implements LockManagerLike {
  request<T>(
    _name: string,
    _options: { mode: "exclusive"; ifAvailable: true },
    callback: (lock: { name: string; mode: string } | null) => T | Promise<T>,
  ): Promise<T> {
    return Promise.resolve(callback(null));
  }
}

class DelayedLockManager implements LockManagerLike {
  private pending: (() => void) | undefined;

  get hasPending(): boolean {
    return Boolean(this.pending);
  }

  request<T>(
    name: string,
    options: { mode: "exclusive"; ifAvailable: true },
    callback: (lock: { name: string; mode: string } | null) => T | Promise<T>,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.pending = () => {
        Promise.resolve(callback({ name, mode: options.mode })).then(resolve, reject);
      };
    });
  }

  grant(): void {
    const pending = this.pending;
    if (!pending) throw new Error("No pending Web Lock request");
    this.pending = undefined;
    pending();
  }
}
