import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { App } from './App';
import { ensureFontsLoaded } from './render/fontLoader';
import { registerCustomThemes } from './render/customThemeRegistry';
import { loadThemeLibrary } from './lib/customThemes';

// Feature-detect Popover API polyfill only if missing
if (typeof HTMLElement !== 'undefined' && !Object.hasOwn(HTMLElement.prototype, 'popover')) {
  // Graceful degradation in ancient browsers
}

void ensureFontsLoaded();
// Imported theme templates are app-wide: make them available before any project draws
registerCustomThemes(loadThemeLibrary());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
