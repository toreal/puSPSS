import { useEffect, useSyncExternalStore } from 'react';
import { store } from '../data/store';

/** 訂閱整個 store；任何變更都會重新繪製（畫面有虛擬捲動，成本可接受） */
export function useStore() {
  useSyncExternalStore(store.subscribe, store.getVersion);
  return store;
}

export function useKey(handler: (e: KeyboardEvent) => void) {
  useEffect(() => {
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });
}
