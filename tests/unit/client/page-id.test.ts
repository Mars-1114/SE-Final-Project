// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  PAGE_ID_STORAGE_KEY,
  PageIdentityError,
  PageIdentityManager,
} from "../../../src/client/auth/page-id";
import type { LockManagerLike } from "../../../src/client/auth/page-id";

class MemoryStorage {
  private values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  clone(): MemoryStorage {
    const cloned = new MemoryStorage();
    for (const [key, value] of this.values) cloned.setItem(key, value);
    return cloned;
  }
}

class FakeLockManager implements LockManagerLike {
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
}

class DelayedLockManager implements LockManagerLike {
  readonly pending: Array<{
    name: string;
    callback: (lock: { name: string; mode: string } | null) => unknown;
    resolve: (value: unknown) => void;
    reject: (reason: unknown) => void;
  }> = [];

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
    try {
      Promise.resolve(request.callback({ name: request.name, mode: "exclusive" }))
        .then(request.resolve, request.reject);
    } catch (error) {
      request.reject(error);
    }
  }
}

const originalPageId = "11111111-1111-4111-8111-111111111111";
const freshPageId = "22222222-2222-4222-8222-222222222222";

describe("PageIdentityManager", () => {
  it("rotates a copied sessionStorage page ID when another document holds its lock", async () => {
    const locks = new FakeLockManager();
    const originalStorage = new MemoryStorage();
    originalStorage.setItem(PAGE_ID_STORAGE_KEY, originalPageId);
    const copiedStorage = originalStorage.clone();
    const original = new PageIdentityManager({ storage: originalStorage, lockManager: locks });
    const duplicate = new PageIdentityManager({
      storage: copiedStorage,
      lockManager: locks,
      createId: () => freshPageId,
    });

    expect(await original.acquirePageId()).toBe(originalPageId);
    expect(await duplicate.acquirePageId()).toBe(freshPageId);
    expect(originalStorage.getItem(PAGE_ID_STORAGE_KEY)).toBe(originalPageId);
    expect(copiedStorage.getItem(PAGE_ID_STORAGE_KEY)).toBe(freshPageId);

    await duplicate.releaseForPageHide();
    await original.releaseForPageHide();
  });

  it("reacquires after pagehide and rotates if another page took the former ID", async () => {
    const locks = new FakeLockManager();
    const resumedStorage = new MemoryStorage();
    resumedStorage.setItem(PAGE_ID_STORAGE_KEY, originalPageId);
    const resumed = new PageIdentityManager({
      storage: resumedStorage,
      lockManager: locks,
      createId: () => freshPageId,
    });
    const otherStorage = resumedStorage.clone();
    const other = new PageIdentityManager({ storage: otherStorage, lockManager: locks });

    expect(await resumed.acquirePageId()).toBe(originalPageId);
    await resumed.releaseForPageHide();
    expect(await other.acquirePageId()).toBe(originalPageId);

    expect(await resumed.acquirePageId()).toBe(freshPageId);
    await resumed.releaseForPageHide();
    await other.releaseForPageHide();
  });

  it("cancels a pending acquisition on pagehide and releases a delayed grant", async () => {
    const locks = new DelayedLockManager();
    const storage = new MemoryStorage();
    storage.setItem(PAGE_ID_STORAGE_KEY, originalPageId);
    const manager = new PageIdentityManager({ storage, lockManager: locks });

    const firstAcquisition = manager.acquirePageId();
    await Promise.resolve();
    await Promise.resolve();
    expect(locks.pending).toHaveLength(1);

    await manager.releaseForPageHide();
    const resumedAcquisition = manager.acquirePageId();
    await Promise.resolve();
    await Promise.resolve();
    expect(locks.pending).toHaveLength(2);

    locks.grant(0);
    await expect(firstAcquisition).rejects.toBeInstanceOf(PageIdentityError);
    expect(manager.currentPageId).toBeUndefined();

    locks.grant(0);
    await expect(resumedAcquisition).resolves.toBe(originalPageId);
    expect(manager.currentPageId).toBe(originalPageId);
    await manager.releaseForPageHide();
  });

  it("fails closed when Web Locks is unavailable", async () => {
    const manager = new PageIdentityManager({
      storage: new MemoryStorage(),
      lockManager: undefined,
    });
    await expect(manager.acquirePageId()).rejects.toBeInstanceOf(PageIdentityError);
  });

  it("fails closed after three lock collisions", async () => {
    const locks = new FakeLockManager();
    const ids = [originalPageId, freshPageId, "33333333-3333-4333-8333-333333333333"];
    const owners: PageIdentityManager[] = [];
    for (const id of ids) {
      const owner = new PageIdentityManager({
        storage: makeStorage(id),
        lockManager: locks,
      });
      expect(await owner.acquirePageId()).toBe(id);
      // Keep the owner alive so the candidate remains unavailable.
      owners.push(owner);
    }
    let next = 0;
    const duplicate = new PageIdentityManager({
      storage: makeStorage(originalPageId),
      lockManager: locks,
      createId: () => ids[++next],
    });
    await expect(duplicate.acquirePageId()).rejects.toBeInstanceOf(PageIdentityError);
    await Promise.all(owners.splice(0).map((owner) => owner.releaseForPageHide()));
  });
});

function makeStorage(pageId: string): MemoryStorage {
  const storage = new MemoryStorage();
  storage.setItem(PAGE_ID_STORAGE_KEY, pageId);
  return storage;
}

