import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outFile = path.join(__dirname, 'dist-server', 'backend.cjs');

fs.mkdirSync(path.dirname(outFile), { recursive: true });

// Ensure compiled frontend dist/ exists
const webDist = path.join(rootDir, 'dist');
if (!fs.existsSync(path.join(webDist, 'index.html'))) {
  throw new Error('Frontend build missing (dist/index.html). Run "npm run build" in project root first.');
}

await build({
  entryPoints: [path.join(__dirname, 'backend-entry.ts')],
  bundle: true,
  minify: true,
  treeShaking: true,
  sourcemap: false,
  legalComments: 'none',
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: outFile,
  external: ['better-sqlite3'],
  banner: {
    js: 'const __dipenImportMetaUrl=require("url").pathToFileURL(__filename).href;',
  },
  define: {
    'import.meta.url': '__dipenImportMetaUrl',
  },
  logLevel: 'info',
});

console.log('[desktop] Bundled embedded server to desktop/dist-server/backend.cjs');
