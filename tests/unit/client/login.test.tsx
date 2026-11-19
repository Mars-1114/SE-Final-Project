// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../../../src/client/App";
import {
  PAGE_ID_STORAGE_KEY,
  PageIdentityManager,
} from "../../../src/client/auth/page-id";
import type { LockManagerLike } from "../../../src/client/auth/page-id";
import LoginForm from "../../../src/client/components/LoginForm";
import StudentPage from "../../../src/client/pages/StudentPage";
import TeacherPage from "../../../src/client/pages/TeacherPage";
import { AUTH_MESSAGES } from "../../../src/shared/auth-contracts";

const PAGE_ID = "11111111-1111-4111-8111-111111111111";
const FRESH_PAGE_ID = "22222222-2222-4222-8222-222222222222";
const makePassword = () => randomBytes(18).toString("base64url");
const originalLocksDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks");

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  if (originalLocksDescriptor) Object.defineProperty(navigator, "locks", originalLocksDescriptor);
  else Reflect.deleteProperty(navigator, "locks");
});

describe("LoginForm", () => {
  it("shows the field-specific Traditional Chinese errors without sending a request", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<LoginForm pageId={PAGE_ID} onAuthenticated={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: /登入課堂/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(AUTH_MESSAGES.emptyAccount);
    await user.type(screen.getByLabelText("帳號 ID"), "S001");
    await user.click(screen.getByRole("button", { name: /登入課堂/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(AUTH_MESSAGES.emptyPassword);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("masks the password and submits a normalized account ID once", async () => {
    const user = userEvent.setup();
    const passwordValue = makePassword();
    const onAuthenticated = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          identity: { accountId: "S001", name: "學生甲（合成資料）", role: "student", groupId: "G01" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<LoginForm pageId={PAGE_ID} onAuthenticated={onAuthenticated} />);

    const account = screen.getByLabelText("帳號 ID");
    const password = screen.getByLabelText("密碼");
    expect(password).toHaveAttribute("type", "password");
    await user.type(account, "  S001  ");
    await user.type(password, passwordValue);
    await user.click(screen.getByRole("button", { name: /登入課堂/ }));

    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledWith(expect.objectContaining({ groupId: "G01" })));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toEqual({
      accountId: "S001",
      password: passwordValue,
      pageId: PAGE_ID,
    });
  });

  it("keeps only one login request outstanding from this page", async () => {
    const user = userEvent.setup();
    const passwordValue = makePassword();
    let resolveResponse!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (resolveResponse = resolve)));
    vi.stubGlobal("fetch", fetchMock);
    render(<LoginForm pageId={PAGE_ID} onAuthenticated={vi.fn()} />);
    await user.type(screen.getByLabelText("帳號 ID"), "T001");
    await user.type(screen.getByLabelText("密碼"), passwordValue);
    const submit = screen.getByRole("button", { name: /登入課堂/ });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveResponse(
      new Response(JSON.stringify({ identity: { accountId: "T001", name: "老師", role: "teacher", groupId: null } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
});

describe("role pages", () => {
  it("shows teacher and student identities with the server-assigned group", () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const path = String(input);
      return path.endsWith("/import-flows")
        ? new Response(JSON.stringify({ flowId: "test-flow" }), { status: 200 })
        : new Response(JSON.stringify({ revision: "initial", currentNote: null }), { status: 200 });
    }));
    const { rerender } = render(
      <TeacherPage pageId={PAGE_ID} identity={{ accountId: "T001", name: "林老師（合成資料）", role: "teacher", groupId: null }} />,
    );
    expect(screen.getByText("教師工作區")).toBeInTheDocument();
    expect(screen.getByText("老師 林老師（合成資料）")).toBeInTheDocument();

    rerender(
      <StudentPage identity={{ accountId: "S003", name: "學生丙（合成資料）", role: "student", groupId: "G02" }} />,
    );
    expect(screen.getByText("學生工作區")).toBeInTheDocument();
    expect(screen.getByText("G02")).toBeInTheDocument();
  });
});

describe("App authentication lifecycle", () => {
  it("renders translated login labels after session recovery returns 401", async () => {
    installLockManager(new ImmediateLockManager());
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    const fetchMock = installFetch(async () => jsonResponse(401, { error: "未登入" }));

    render(<App />);

    expect(await screen.findByRole("button", { name: /登入課堂/ })).toBeInTheDocument();
    expect(screen.getByText("課堂登入")).toBeInTheDocument();
    expect(screen.getByText("一起學習")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/CLASSROOM ACCESS|LEARN TOGETHER/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rotates a copied page ID and shows login after the fresh page cookie is rejected", async () => {
    const locks = new ImmediateLockManager();
    installLockManager(locks);
    const originalStorage = new TestStorage();
    originalStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    const originalPage = new PageIdentityManager({ storage: originalStorage, lockManager: locks });
    expect(await originalPage.acquirePageId()).toBe(PAGE_ID);
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    vi.stubGlobal("crypto", { randomUUID: () => FRESH_PAGE_ID });
    const fetchMock = installFetch(async () => jsonResponse(401, { error: "未登入" }));

    render(<App />);

    expect(await screen.findByRole("button", { name: /登入課堂/ })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchPageId(fetchMock)).toBe(FRESH_PAGE_ID);
    expect(window.sessionStorage.getItem(PAGE_ID_STORAGE_KEY)).toBe(FRESH_PAGE_ID);
    expect(originalPage.currentPageId).toBe(PAGE_ID);
    await originalPage.releaseForPageHide();
  });

  it("does not recover after pagehide when a delayed lock grant or login callback arrives", async () => {
    const locks = new DelayedAppLockManager();
    installLockManager(locks);
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    let resolveLogin!: (response: Response) => void;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        return new Promise<Response>((resolve) => {
          resolveLogin = resolve;
        });
      }
      return jsonResponse(401, { error: "未登入" });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(<App />);
    await waitFor(() => expect(locks.pending).toHaveLength(1));
    fireEvent(window, new Event("pagehide"));
    locks.grant(0);
    await waitFor(() => expect(locks.pending).toHaveLength(0));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container).toHaveTextContent("正在確認分頁登入狀態");

    fireEvent(window, new Event("pageshow"));
    await waitFor(() => expect(locks.pending).toHaveLength(1));
    expect(fetchMock).not.toHaveBeenCalled();
    locks.grant(0);
    expect(await screen.findByRole("button", { name: /登入課堂/ })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("帳號 ID"), { target: { value: "T001" } });
    fireEvent.change(screen.getByLabelText("密碼"), { target: { value: makePassword() } });
    fireEvent.click(screen.getByRole("button", { name: /登入課堂/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    fireEvent(window, new Event("pagehide"));
    resolveLogin(jsonResponse(200, { identity: TEACHER_IDENTITY }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("教師工作區")).not.toBeInTheDocument();
    expect(container).toHaveTextContent("正在確認分頁登入狀態");
  });

  it("fails closed with the specified message after repeated lock contention", async () => {
    installLockManager(new BusyLockManager());
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    vi.stubGlobal("crypto", { randomUUID: () => FRESH_PAGE_ID });
    const fetchMock = installFetch(async () => jsonResponse(200, { identity: TEACHER_IDENTITY }));

    render(<App />);

    expect(await screen.findByRole("alert")).toHaveTextContent(AUTH_MESSAGES.pageIdentityUnavailable);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText("教師工作區")).not.toBeInTheDocument();
  });

  it.each(["session-revoked", "session-expired"] as const)(
    "returns to login and closes the stream after %s",
    async (eventName) => {
      installLockManager(new ImmediateLockManager());
      window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
      installFetch(async () => jsonResponse(200, { identity: TEACHER_IDENTITY }));
      installEventSource();

      render(<App />);
      expect(await screen.findByText("教師工作區")).toBeInTheDocument();
      const source = FakeEventSource.instances[0]!;

      source.emit(eventName);

      expect(await screen.findByRole("button", { name: /登入課堂/ })).toBeInTheDocument();
      expect(source.closed).toBe(true);
    },
  );

  it("revalidates after an event-stream disconnect and logs out on an invalid session", async () => {
    installLockManager(new ImmediateLockManager());
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    let sessionCalls = 0;
    const fetchMock = installFetch(async (input) => {
      const path = String(input);
      if (path.endsWith("/api/guided-notes/current")) return jsonResponse(200, { revision: "initial", currentNote: null });
      if (path.endsWith("/api/guided-notes/import-flows")) return jsonResponse(200, { flowId: "test-flow" });
      if (path.startsWith("/api/guided-notes/")) return new Response(null, { status: 204 });
      if (!path.endsWith("/api/auth/session")) return jsonResponse(404, { error: "找不到服務" });
      sessionCalls += 1;
      return sessionCalls === 1
        ? jsonResponse(200, { identity: TEACHER_IDENTITY })
        : jsonResponse(401, { error: "登入已失效" });
    });
    installEventSource();

    render(<App />);
    expect(await screen.findByText("教師工作區")).toBeInTheDocument();
    FakeEventSource.instances[0]!.disconnect();

    expect(await screen.findByRole("button", { name: /登入課堂/ })).toBeInTheDocument();
    expect(sessionCalls).toBe(2);
    expect(fetchMock).toHaveBeenCalled();
    expect(FakeEventSource.instances[0]!.closed).toBe(true);
  });

  it("hides authenticated content during visible-page session revalidation", async () => {
    installLockManager(new ImmediateLockManager());
    window.sessionStorage.setItem(PAGE_ID_STORAGE_KEY, PAGE_ID);
    let resolveResume!: (response: Response) => void;
    let sessionCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/api/guided-notes/current")) return jsonResponse(200, { revision: "initial", currentNote: null });
      if (path.endsWith("/api/guided-notes/import-flows")) return jsonResponse(200, { flowId: "test-flow" });
      if (path.startsWith("/api/guided-notes/")) return new Response(null, { status: 204 });
      if (!path.endsWith("/api/auth/session")) return jsonResponse(404, { error: "找不到服務" });
      sessionCalls += 1;
      if (sessionCalls === 1) return jsonResponse(200, { identity: TEACHER_IDENTITY });
      return new Promise<Response>((resolve) => {
        resolveResume = resolve;
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    installEventSource();

    render(<App />);
    expect(await screen.findByText("教師工作區")).toBeInTheDocument();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    fireEvent(document, new Event("visibilitychange"));

    await waitFor(() => expect(sessionCalls).toBe(2));
    expect(screen.queryByText("教師工作區")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("正在確認分頁登入狀態");
    resolveResume(jsonResponse(200, { identity: TEACHER_IDENTITY }));
    expect(await screen.findByText("教師工作區")).toBeInTheDocument();
  });
});

const TEACHER_IDENTITY = {
  accountId: "T001",
  name: "林老師（合成資料）",
  role: "teacher" as const,
  groupId: null,
};

class TestStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

class ImmediateLockManager implements LockManagerLike {
  private readonly held = new Map<string, symbol>();

  request<T>(
    name: string,
    options: { mode: "exclusive"; ifAvailable: true },
    callback: (lock: { name: string; mode: string } | null) => T | Promise<T>,
  ): Promise<T> {
    if (this.held.has(name)) return Promise.resolve(callback(null));
    const token = Symbol(name);
    this.held.set(name, token);
    return Promise.resolve(callback({ name, mode: options.mode })).finally(() => {
      if (this.held.get(name) === token) this.held.delete(name);
    });
  }

  isHeld(name: string): boolean {
    return this.held.has(name);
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

class DelayedAppLockManager implements LockManagerLike {
  readonly pending: Array<{
    name: string;
    callback: (lock: { name: string; mode: string } | null) => unknown;
    resolve: (value: unknown) => void;
    reject: (reason: unknown) => void;
  }> = [];
  private readonly held = new Map<string, symbol>();

  request<T>(
    name: string,
    _options: { mode: "exclusive"; ifAvailable: true },
    callback: (lock: { name: string; mode: string } | null) => T | Promise<T>,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.pending.push({
        name,
        callback,
        resolve: (value) => resolve(value as T),
        reject,
      });
    });
  }

  grant(index: number): void {
    const [request] = this.pending.splice(index, 1);
    if (!request) throw new Error(`No pending lock request at index ${index}`);
    if (this.held.has(request.name)) {
      Promise.resolve(request.callback(null)).then(request.resolve, request.reject);
      return;
    }
    const token = Symbol(request.name);
    this.held.set(request.name, token);
    try {
      Promise.resolve(request.callback({ name: request.name, mode: "exclusive" }))
        .then(request.resolve, request.reject)
        .finally(() => {
          if (this.held.get(request.name) === token) this.held.delete(request.name);
        });
    } catch (error) {
      this.held.delete(request.name);
      request.reject(error);
    }
  }
}

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  private readonly listeners = new Map<string, Set<EventListener>>();
  closed = false;
  onerror: ((this: EventSource, event: Event) => unknown) | null = null;

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    if (!listener) return;
    const wrapped: EventListener = (event) => {
      if (typeof listener === "function") listener.call(this as unknown as EventSource, event);
      else listener.handleEvent(event);
    };
    const group = this.listeners.get(type) ?? new Set<EventListener>();
    group.add(wrapped);
    this.listeners.set(type, group);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener(new Event(type));
  }

  disconnect(): void {
    this.onerror?.call(this as unknown as EventSource, new Event("error"));
  }
}

function installLockManager(lockManager: LockManagerLike): void {
  Object.defineProperty(navigator, "locks", { configurable: true, value: lockManager });
}

function installEventSource(): void {
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
}

function installFetch(handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(handler);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function fetchPageId(fetchMock: ReturnType<typeof installFetch>): string | undefined {
  const init = fetchMock.mock.calls[0]?.[1];
  return (init?.headers as Record<string, string> | undefined)?.["X-Page-Id"];
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

