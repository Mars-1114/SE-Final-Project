import { AUTH_MESSAGES } from "../../shared/auth-contracts";

export const PAGE_ID_STORAGE_KEY = "classroom-auth-page-id";
const PAGE_ID_LOCK_PREFIX = "auth-page:";
const PAGE_ID_ATTEMPTS = 3;

export interface LockManagerLike {
  request<T>(
    name: string,
    options: { mode: "exclusive"; ifAvailable: true },
    callback: (lock: { name: string; mode: string } | null) => T | Promise<T>,
  ): Promise<T>;
}

export interface PageIdentityEnvironment {
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  lockManager?: LockManagerLike;
  createId?: () => string;
}

export class PageIdentityError extends Error {
  constructor() {
    super(AUTH_MESSAGES.pageIdentityUnavailable);
    this.name = "PageIdentityError";
  }
}

export class PageIdentityManager {
  private readonly storage: PageIdentityEnvironment["storage"];
  private readonly locks: LockManagerLike | undefined;
  private readonly createId: () => string;
  private pageId: string | undefined;
  private locked = false;
  private lifecycleGeneration = 0;
  private releaseCurrentLock: (() => void) | undefined;
  private lockRequest: Promise<unknown> | undefined;
  private acquisition: Promise<string> | undefined;

  constructor(environment?: Partial<PageIdentityEnvironment>) {
    this.storage = environment?.storage ?? window.sessionStorage;
    this.locks =
      environment && Object.prototype.hasOwnProperty.call(environment, "lockManager")
        ? environment.lockManager
        : navigator.locks;
    this.createId = environment?.createId ?? (() => crypto.randomUUID());
  }

  async acquirePageId(): Promise<string> {
    if (this.locked && this.pageId) return this.pageId;
    if (this.acquisition) return this.acquisition;

    const generation = this.lifecycleGeneration;
    const acquisition = this.acquireWithRetries(generation);
    this.acquisition = acquisition;
    try {
      return await acquisition;
    } finally {
      if (this.acquisition === acquisition) this.acquisition = undefined;
    }
  }

  async releaseForPageHide(): Promise<void> {
    this.lifecycleGeneration += 1;
    this.locked = false;
    this.pageId = undefined;
    this.releaseCurrentLock?.();
    this.releaseCurrentLock = undefined;
    this.lockRequest = undefined;
    // Do not wait for a pending Web Lock request here. Its callback checks the
    // generation and immediately releases any lock granted after pagehide.
    this.acquisition = undefined;
  }

  get currentPageId(): string | undefined {
    return this.locked ? this.pageId : undefined;
  }

  private async acquireWithRetries(generation: number): Promise<string> {
    if (!this.locks) throw new PageIdentityError();
    await this.lockRequest?.catch(() => undefined);
    this.assertCurrentGeneration(generation);
    this.lockRequest = undefined;

    let candidate = this.storage.getItem(PAGE_ID_STORAGE_KEY);
    if (!isCanonicalUuid(candidate)) candidate = this.createId();

    for (let attempt = 0; attempt < PAGE_ID_ATTEMPTS; attempt += 1) {
      this.assertCurrentGeneration(generation);
      if (await this.tryAcquire(candidate, generation)) {
        this.assertCurrentGeneration(generation);
        this.pageId = candidate;
        this.locked = true;
        this.storage.setItem(PAGE_ID_STORAGE_KEY, candidate);
        return candidate;
      }
      candidate = this.createId();
    }

    this.assertCurrentGeneration(generation);
    this.storage.removeItem(PAGE_ID_STORAGE_KEY);
    throw new PageIdentityError();
  }

  private async tryAcquire(pageId: string, generation: number): Promise<boolean> {
    let resolveAcquired!: (acquired: boolean) => void;
    let releaseLock!: () => void;
    const acquired = new Promise<boolean>((resolve) => {
      resolveAcquired = resolve;
    });

    const request = this.locks!.request(
      `${PAGE_ID_LOCK_PREFIX}${pageId}`,
      { mode: "exclusive", ifAvailable: true },
      async (lock) => {
        if (!lock) {
          resolveAcquired(false);
          return;
        }

        const released = new Promise<void>((resolve) => {
          releaseLock = resolve;
        });
        if (generation !== this.lifecycleGeneration) {
          resolveAcquired(false);
          return;
        }
        this.releaseCurrentLock = releaseLock;
        resolveAcquired(true);
        await released;
      },
    );
    request.catch(() => resolveAcquired(false));

    const didAcquire = await acquired;
    if (didAcquire && generation === this.lifecycleGeneration) this.lockRequest = request;
    else {
      if (didAcquire) releaseLock();
      await request.catch(() => undefined);
    }
    return didAcquire;
  }

  private assertCurrentGeneration(generation: number): void {
    if (generation !== this.lifecycleGeneration) throw new PageIdentityError();
  }
}

export function isCanonicalUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)
  );
}

