import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/roboto-condensed/400.css';
import '@fontsource/roboto-condensed/700.css';
import './styles.css';
import { Shell } from './shell/Shell.tsx';
import { ToastProvider } from './ui.tsx';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ToastProvider>
      <Shell />
    </ToastProvider>
  </React.StrictMode>,
);
