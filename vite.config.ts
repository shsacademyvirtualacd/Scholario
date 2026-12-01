import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Reads the major-update flag (`forceRefresh`) from public/version.json
 * (or optional VITE_FORCE_REFRESH=true env var).
 *
 * - Set `"forceRefresh": false` in public/version.json for normal small commits
 *   (silent background update on next natural reload, NO popup).
 * - Set `"forceRefresh": true` in public/version.json for major releases
 *   (shows the Refresh / Later banner ONCE for users running an older build).
 */
function readForceRefreshFlag(): boolean {
  if (process.env.VITE_FORCE_REFRESH === 'true') {
    return true;
  }
  try {
    const srcVersionPath = path.resolve(__dirname, 'public', 'version.json');
    if (fs.existsSync(srcVersionPath)) {
      const parsed = JSON.parse(fs.readFileSync(srcVersionPath, 'utf8'));
      return Boolean(parsed?.forceRefresh);
    }
  } catch {}
  return false;
}

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  const isBuild = command === 'build';
  const commitPrefix = process.env.CF_PAGES_COMMIT_SHA
    ? process.env.CF_PAGES_COMMIT_SHA.slice(0, 8)
    : '';
  const buildId = isBuild
    ? `${commitPrefix ? `${commitPrefix}-` : ''}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    : 'dev';
  const forceRefresh = readForceRefreshFlag();

  return {
    appType: 'spa', // Explicitly enable Single Page Application history fallback routing
    define: {
      __APP_VERSION__: JSON.stringify(buildId),
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'versioned-service-worker',
        apply: 'build',
        closeBundle() {
          const swDistPath = path.resolve(__dirname, 'dist', 'sw.js');
          if (fs.existsSync(swDistPath)) {
            let swContent = fs.readFileSync(swDistPath, 'utf8');
            swContent = swContent.replace(/__BUILD_HASH__/g, buildId);
            fs.writeFileSync(swDistPath, swContent, 'utf8');
          }
          try {
            const versionDistPath = path.resolve(__dirname, 'dist', 'version.json');
            fs.writeFileSync(
              versionDistPath,
              JSON.stringify(
                {
                  version: buildId,
                  forceRefresh,
                  builtAt: Date.now(),
                },
                null,
                2
              ),
              'utf8'
            );
          } catch {}
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, 'src'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
    },
    build: {
      // Cloudflare Pages — output to dist/
      outDir: 'dist',
      emptyOutDir: true,
      // Code-split by route (lazy imports handled automatically)
      rollupOptions: {
        output: {
          manualChunks: {
            react: ['react', 'react-dom'],
            router: ['react-router-dom'],
            supabase: ['@supabase/supabase-js'],
          },
        },
      },
    },
  };
});
