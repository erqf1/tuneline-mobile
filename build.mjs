// Bündelt die App nach www/app.js (für Capacitor und den Browser zum Testen)
import { build } from 'esbuild';

const dev = process.argv.includes('--dev');
await build({
  entryPoints: ['src/app.js'], bundle: true, minify: !dev, sourcemap: dev ? 'inline' : false, legalComments: 'none',
  format: 'iife', target: ['chrome100', 'safari15'], outfile: 'www/app.js', logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
});
