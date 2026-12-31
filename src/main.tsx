import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { config } from 'zod';
import { App } from './ui/App.tsx';
import './ui/app.css';

// The site forbids eval (public/_headers): without this zod tries it and the browser reports it.
config({ jitless: true });

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
