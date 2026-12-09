// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import react from '@astrojs/react';
import { localSyncPlugin } from './scripts/local-sync-plugin.mjs';

export default defineConfig({
  // Replace with your production URL. It is used for canonical links and
  // absolute Open Graph URLs.
  site: 'https://www.example.com',
  output: 'static',
  // React powers the interactive islands (menus, toggles, marquees, scroll effects).
  integrations: [react()],
  trailingSlash: 'ignore',
  vite: {
    plugins: [tailwindcss(), localSyncPlugin()],
  },
});
