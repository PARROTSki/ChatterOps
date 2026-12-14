/*
  The window's page starts here: the font and styles, the bridge to the main process (or the mock in a browser),
  then the app.
*/
import '@fontsource-variable/inter';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { loadBridge } from './lib/bridge';
import { applyTheme } from './lib/store';

async function start() {
  // Follow the system until the app says which theme to show, so dark mode doesn't flash white.
  applyTheme(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const container = document.getElementById('root');
  if (!container) return;
  try {
    await loadBridge();
  } catch (err) {
    // Plain words, no React: nothing else works without the bridge.
    container.innerHTML = '';
    const message = document.createElement('p');
    message.style.cssText = 'margin:0;padding:48px 32px;font:14px/1.5 system-ui,sans-serif;text-align:center;color:var(--text-2)';
    message.textContent = err instanceof Error ? err.message : 'ChatterOps couldn’t start. Quit it and open it again.';
    container.append(message);
    return;
  }
  createRoot(container).render(<App />);
}

void start();
