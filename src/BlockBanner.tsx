import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

let currentBanner: string | null = null;
const listeners = new Set<() => void>();

export function setBlockBanner(text: string | null) {
  currentBanner = text;
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const getSnapshot = () => currentBanner;

export function BlockBanner() {
  const banner = useSyncExternalStore(subscribe, getSnapshot);

  if (!banner) return null;

  return createPortal(
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 50,
        padding: '10px 0',
        textAlign: 'center',
        color: 'white',
        background: 'transparent',
        fontWeight: 800,
        fontSize: '1.25rem',
        letterSpacing: '0.1em',
        textTransform: 'uppercase',
        pointerEvents: 'none',
      }}
    >
      {banner}
    </div>,
    document.body,
  );
}
