import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { MirvoHybridStemApp } from './src-hybrid/main.tsx';
import './index.css';

// Ensure returning mobile & desktop browsers never stay stuck on an old cached PWA Service Worker.
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const SW_RESET_KEY = 'mirvo_sw_reset_v3';
  const SW_RELOAD_KEY = 'mirvo_sw_reloaded_v3';
  const hadController = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    try {
      if (sessionStorage.getItem(SW_RELOAD_KEY) === '1') return;
      sessionStorage.setItem(SW_RELOAD_KEY, '1');
    } catch {
      // Ignore storage access errors in private browsing
    }
    window.location.reload();
  });

  void (async () => {
    let alreadyReset = false;
    try {
      alreadyReset = localStorage.getItem(SW_RESET_KEY) === '1';
    } catch {
      alreadyReset = false;
    }

    if (!alreadyReset) {
      try {
        localStorage.setItem(SW_RESET_KEY, '1');
      } catch {
        // Ignore storage errors
      }
      try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((reg) => reg.unregister().catch(() => false)));
        if ('caches' in window) {
          const names = await caches.keys();
          await Promise.all(
            names
              .filter(
                (name) =>
                  name.startsWith('mirvo-pages-') ||
                  name.startsWith('mirvo-poc-') ||
                  name.startsWith('workbox-precache')
              )
              .map((name) => caches.delete(name).catch(() => false))
          );
        }
        if (hadController && registrations.length > 0) {
          window.location.reload();
          return;
        }
      } catch {
        // Fall through cleanly if SW APIs are restricted
      }
    } else {
      try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(
          registrations.map((reg) => {
            if (reg.waiting) {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
            return reg.update().catch(() => undefined);
          })
        );
      } catch {
        // Ignore update check failure when offline
      }
    }
  })();
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <MirvoHybridStemApp />
  </ErrorBoundary>
);
