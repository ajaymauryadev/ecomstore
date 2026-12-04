import { savedDataStatus } from './savedDataSlice';
import { diagnosticsEnabled, markPerformance, recordDuration } from '../diagnostics/performance';

export async function registerOfflineShell(store) {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const started = diagnosticsEnabled() ? performance.now() : null;
  try {
    const registration = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    store.dispatch(savedDataStatus({ shellReady: true }));
    markPerformance('service-worker:ready');
    const preparing = new WeakSet();
    const prepareWorkspace = () => {
      const role = store.getState().auth.user?.role;
      if (!['store_owner', 'staff', 'packer', 'delivery', 'super_admin'].includes(role)) return;
      for (const worker of [registration.active, registration.waiting]) {
        if (!worker || preparing.has(worker)) continue;
        preparing.add(worker);
        const channel = new MessageChannel();
        channel.port1.onmessage = ({ data }) => {
          channel.port1.close();
          if (!data?.ready) preparing.delete(worker);
        };
        worker.postMessage({ type: 'CACHE_WORKSPACE_ASSETS' }, [channel.port2]);
      }
    };
    prepareWorkspace();
    store.subscribe(prepareWorkspace);
    registration.addEventListener('updatefound', () => {
      registration.installing?.addEventListener('statechange', prepareWorkspace);
    });
  } catch {
    store.dispatch(savedDataStatus({ storageError: 'Offline app assets could not be prepared. Reloading without internet may not work.' }));
  }
  finally { if (started !== null) recordDuration('serviceWorker.ready', performance.now() - started); }
}
