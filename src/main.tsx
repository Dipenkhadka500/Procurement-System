import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from '../frontend/src/App.tsx';
import './index.css';

registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(<App />);
