import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(process.argv[2] || join(project, 'outputs/pages'));
if (output === project || project.startsWith(output + '/')) throw new Error('Output must not overwrite project source.');
await mkdir(output, { recursive: true });
await build({
  configFile: false,
  root: join(project, 'deployment'),
  base: './',
  publicDir: join(project, 'public'),
  plugins: [react()],
  define: { 'import.meta.env.VITE_DATA_MODE': JSON.stringify('archive') },
  resolve: { alias: { '@': project } },
  css: { postcss: project },
  build: { outDir: output, emptyOutDir: true, target: 'es2020', sourcemap: false },
});
await writeFile(join(output, '.nojekyll'), '');
console.log(JSON.stringify({ output, dataMode: 'archive', status: 'pages_build_ready' }));
