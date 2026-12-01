import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import './styles/fonts/fonts.css';
import './styles/legacy.css';
import './styles/app.css';
import { App } from './App';
import { startPwa } from './platform/pwa';

void startPwa();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
