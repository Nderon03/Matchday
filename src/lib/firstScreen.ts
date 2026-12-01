import { useEffect, useSyncExternalStore } from 'react';

/**
 * "The first screen has drawn": the loading screen stays up until a real screen is on show, so
 * opening the website never flashes black while a screen's code downloads. Screens report it
 * through `useFirstScreenShown()` (built into Screen, AuthShell and the landing page).
 */
let shown = false;
const listeners = new Set<() => void>();

export function markFirstScreenShown() {
  if (shown) return;
  shown = true;
  listeners.forEach((l) => l());
}

/** Call in a screen wrapper: marks the first screen shown once it has been drawn. */
export function useReportScreenShown() {
  useEffect(() => { markFirstScreenShown(); }, []);
}

/** True once any screen has been drawn. */
export function useFirstScreenShown() {
  return useSyncExternalStore(
    (onChange) => { listeners.add(onChange); return () => { listeners.delete(onChange); }; },
    () => shown,
    () => shown,
  );
}
