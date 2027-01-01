import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    {
      name: 'disable-hmr-websocket-in-iframe',
      apply: 'serve',
      enforce: 'post',
      transform(code, id) {
        if (id.includes('/vite/dist/client/client.mjs') || id.includes('@vite/client')) {
          return code
            .replace(
              /transport\.connect\(createHMRHandler\(handleMessage\)\);?/g,
              '/* HMR WebSocket disabled */'
            )
            .replace(
              /throw new Error\(["']send was called before connect["']\);?/g,
              'return;'
            )
            .replace(
              /throw new Error\(["']invoke was called before connect["']\);?/g,
              'return undefined;'
            );
        }
        if (id.includes('pwa-entry-point-loaded')) {
          return code.replace(
            /import\.meta\.hot\.send\([^)]*\);?/g,
            "if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/dev-sw.js?dev-sw', { scope: '/', type: 'module' }).catch(() => {}); }"
          );
        }
        return null;
      },
    },
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: '.',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      includeAssets: [
        'icon.svg',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png',
        'offline-3d-primitives.json',
      ],
      manifest: {
        id: '/',
        name: 'Mirvo — Jonli AI Dars',
        short_name: 'Mirvo',
        description:
          "Istalgan mavzuni yoz — Mirvik darhol interaktiv simulyatsiya qurib jonli o‘zbekcha ovozda tushuntiradi.",
        theme_color: '#F8FAFC',
        background_color: '#F8FAFC',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: '/pwa-192x192.png?v=4',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-512x512.png?v=4',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-maskable-512x512.png?v=4',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,ttf,json}'],
        maximumFileSizeToCacheInBytes: 25 * 1024 * 1024,
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
  ],
  resolve: {
    dedupe: ['react', 'react-dom', 'three'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/')
          ) {
            return 'vendor-core';
          }
          if (id.includes('node_modules/three')) {
            return 'vendor-three';
          }
          if (
            id.includes('node_modules/pixi.js') ||
            id.includes('node_modules/phaser') ||
            id.includes('node_modules/@rive-app/') ||
            id.includes('node_modules/zdog')
          ) {
            return 'vendor-canvas2d';
          }
          if (
            id.includes('node_modules/konva') ||
            id.includes('node_modules/react-konva')
          ) {
            return 'vendor-konva';
          }
          if (
            id.includes('node_modules/mafs') ||
            id.includes('node_modules/jsxgraph')
          ) {
            return 'vendor-math-geo';
          }
          if (id.includes('node_modules/@dimforge/rapier')) {
            return 'vendor-rapier2d';
          }
          if (id.includes('node_modules/@rdkit/')) {
            return 'vendor-rdkit';
          }
          if (
            id.includes('node_modules/gsap') ||
            id.includes('node_modules/motion') ||
            id.includes('node_modules/@motion-canvas/')
          ) {
            return 'vendor-animation';
          }
          if (
            id.includes('node_modules/@xyflow/') ||
            id.includes('node_modules/cytoscape')
          ) {
            return 'vendor-xyflow';
          }
          if (
            id.includes('node_modules/echarts') ||
            id.includes('node_modules/d3') ||
            id.includes('node_modules/d3-')
          ) {
            return 'vendor-charts';
          }
          if (id.includes('node_modules/katex')) {
            return 'vendor-katex';
          }
          if (id.includes('node_modules/plotly.js-dist-min')) {
            return 'vendor-plotly';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    hmr: false,
  },
});
