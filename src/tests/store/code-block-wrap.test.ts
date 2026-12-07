/**
 * The line-wrap choice for code blocks: one for all blocks, kept in
 * localStorage so it survives a restart, and read when the store is created.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

async function loadStore() {
  vi.resetModules();
  return (await import('../../renderer/store')).useAppStore;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('code block wrap choice', () => {
  it('is off when nothing was saved', async () => {
    vi.stubGlobal('localStorage', fakeStorage());
    const store = await loadStore();
    expect(store.getState().codeBlockWrap).toBe(false);
  });

  it('starts with the saved choice', async () => {
    vi.stubGlobal('localStorage', fakeStorage({ 'code-block-wrap': 'true' }));
    const store = await loadStore();
    expect(store.getState().codeBlockWrap).toBe(true);
  });

  it('saves each change', async () => {
    const storage = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    const store = await loadStore();

    store.getState().setCodeBlockWrap(true);
    expect(store.getState().codeBlockWrap).toBe(true);
    expect(storage.data.get('code-block-wrap')).toBe('true');

    store.getState().setCodeBlockWrap(false);
    expect(store.getState().codeBlockWrap).toBe(false);
    expect(storage.data.get('code-block-wrap')).toBe('false');
  });

  it('still applies the choice when localStorage cannot be used', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    const store = await loadStore();
    expect(store.getState().codeBlockWrap).toBe(false);

    store.getState().setCodeBlockWrap(true);
    expect(store.getState().codeBlockWrap).toBe(true);
  });
});
