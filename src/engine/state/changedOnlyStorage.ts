import { createJSONStorage } from 'zustand/middleware';

/**
 * localStorage for `persist` that skips saves which would write what is already there. zustand saves
 * after every set(), and localStorage writes block the main thread: combat state changes many times
 * a second while the few saved fields almost never do.
 */
export const changedOnlyStorage = <T>() =>
  createJSONStorage<T>(() => {
    const store = window.localStorage;
    const saved = new Map<string, string>();
    return {
      getItem: (name) => store.getItem(name),
      setItem: (name, value) => {
        if (saved.get(name) === value) return;
        store.setItem(name, value);
        saved.set(name, value);
      },
      removeItem: (name) => {
        saved.delete(name);
        store.removeItem(name);
      },
    };
  });
