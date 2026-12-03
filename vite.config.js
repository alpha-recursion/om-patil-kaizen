// Everything ships inside the app: the map libraries are bundled from node_modules, and the Pune
// map tiles are static files under public/tiles (see tools/fetch-tiles.mjs).
import { defineConfig } from 'vite';

export default defineConfig({
  base: './', // relative paths, so the build runs from a file:// or app-bundle origin
  worker: { format: 'es' }, // the road graph and map workers are ES modules
  build: {
    target: 'es2022',
  },
});
