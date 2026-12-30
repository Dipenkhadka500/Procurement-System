import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from '../frontend/src/App.tsx';
import './index.css';

registerSW({ immediate: true });

// Purge legacy Service Worker API cache from older builds so every computer gets live data
if (typeof window !== 'undefined' && 'caches' in window) {
  window.caches.delete('dipen-api-get-cache').catch(() => {});
}

createRoot(document.getElementById('root')!).render(<App />);
