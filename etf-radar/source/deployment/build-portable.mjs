import { build } from 'vite';
import react from '@vitejs/plugin-react';
import ts from 'typescript';
import { mkdir, readFile, writeFile, cp, readdir } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(process.argv[2] || join(project, 'outputs/etf-radar-portable'));
if (output === project || project.startsWith(output + '/')) throw new Error('Output must not overwrite project source.');

await mkdir(output, { recursive: true });
await build({
  configFile: false,
  root: join(project, 'deployment'),
  publicDir: join(project, 'public'),
  plugins: [react()],
  resolve: { alias: { '@': project } },
  css: { postcss: project },
  build: {
    outDir: join(output, 'public'),
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: false,
  },
});

await mkdir(join(output, 'server'), { recursive: true });
for (const moduleName of ['market-data', 'volatility-data', 'valuation-sp', 'valuation-ndx', 'valuation-hom', 'valuation-service', 'valuation-summary', 'valuation-summary-service', 'valuation-analytics']) {
const serverSource = await readFile(join(project, `lib/${moduleName}.ts`), 'utf8');
const compiled = ts.transpileModule(serverSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  reportDiagnostics: true,
});
const errors = (compiled.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error);
if (errors.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(errors, {
  getCanonicalFileName: file => file, getCurrentDirectory: () => project, getNewLine: () => '\n',
}));
await writeFile(join(output, `server/${moduleName}.mjs`), compiled.outputText.replace(/(from ['"]\.\/valuation-[a-z-]+)(?:\.ts)?(['"])/g, '$1.mjs$2'));
}

for (const filename of ['server.mjs', 'Dockerfile', 'compose.yaml', 'nginx.conf.example', '.dockerignore']) {
  await cp(join(project, 'deployment', filename), join(output, filename));
}
await cp(join(project, 'deployment/DEPLOY.zh-CN.md'), join(output, 'README.zh-CN.md'));
await writeFile(join(output, 'package.json'), JSON.stringify({
  name: 'etf-premium-radar-portable', version: '1.0.0', private: true,
  description: 'Standalone public ETF dashboard with same-origin Node market API',
  type: 'module', engines: { node: '>=22.13.0' }, scripts: { start: 'node server.mjs' },
}, null, 2) + '\n');

// Include a rebuildable, deliberately limited source export. Never copy .git,
// platform bindings, environment files, credentials, or dependency caches.
const sourceOutput = join(output, 'source');
for (const filename of ['app/page.tsx', 'app/globals.css', 'components/premium-chart.tsx', 'components/chart.module.css', 'components/decision-workspace.tsx', 'components/decision.module.css', 'components/decision-charts.tsx', 'lib/decision-analytics.ts', 'lib/analytics.ts', 'lib/market-data.ts', 'lib/data-client.ts', 'lib/update-status.ts', 'components/update-status.tsx', 'components/update-status.module.css', 'tests/update-status.test.ts', 'scripts/collect-pages-data.mjs', 'tests/collect-pages-data.test.mjs', 'tests/data-client.test.ts', 'postcss.config.mjs', 'tests/analytics.test.ts', 'tests/decision-analytics.test.ts', 'tests/decision-data.test.ts', 'docs/decision-parity.md', 'docs/volatility-methodology.md', 'scripts/refresh-market-archives.mjs', 'scripts/refresh-volatility-archive.mjs', 'components/volatility-workspace.tsx', 'components/volatility-charts.tsx', 'components/volatility.module.css', 'components/volatility-overlay.tsx', 'components/volatility-overlay.module.css', 'lib/volatility-data.ts', 'lib/volatility-analytics.ts', 'tests/volatility-data.test.ts', 'tests/volatility-analytics.test.ts', 'README.md']) {
  await mkdir(dirname(join(sourceOutput, filename)), { recursive: true });
  await cp(join(project, filename), join(sourceOutput, filename));
}
for (const dir of ['components', 'lib', 'scripts', 'tests']) {
  const names = (await readdir(join(project, dir))).filter(name => /^(?:(?:refresh|render)-)?valuation[-.]/.test(name) && name !== 'valuation-store.ts');
  await mkdir(join(sourceOutput, dir), { recursive: true });
  for (const name of names) await cp(join(project, dir, name), join(sourceOutput, dir, name));
}
await cp(join(project, 'deployment'), join(sourceOutput, 'deployment'), { recursive: true });
await cp(join(project, 'public'), join(sourceOutput, 'public'), { recursive: true });
const dependencies = {}, devDependencies = {};
for (const name of ['react', 'react-dom', 'lucide-react']) {
  dependencies[name] = JSON.parse(await readFile(join(project, 'node_modules', name, 'package.json'), 'utf8')).version;
}
for (const name of ['vite', '@vitejs/plugin-react', '@tailwindcss/postcss', 'tailwindcss', 'typescript', '@types/node', '@types/react', '@types/react-dom']) {
  devDependencies[name] = JSON.parse(await readFile(join(project, 'node_modules', name, 'package.json'), 'utf8')).version;
}
await writeFile(join(sourceOutput, 'package.json'), JSON.stringify({
  name: 'etf-premium-radar-source', version: '1.0.0', private: true, type: 'module',
  engines: { node: '>=22.13.0' },
  scripts: { build: 'node deployment/build-portable.mjs', 'build:pages': 'node deployment/build-pages.mjs', test: 'node --experimental-strip-types --test tests/*.test.ts tests/*.test.mjs deployment/server.test.mjs', 'collect:pages': 'node scripts/collect-pages-data.mjs --mode=auto' },
  dependencies, devDependencies,
}, null, 2) + '\n');
await writeFile(join(sourceOutput, 'tsconfig.json'), JSON.stringify({
  compilerOptions: {
    target: 'ES2020', lib: ['dom', 'dom.iterable', 'esnext'], skipLibCheck: true,
    strict: true, noEmit: true, esModuleInterop: true, module: 'esnext',
    moduleResolution: 'bundler', jsx: 'react-jsx', paths: { '@/*': ['./*'] }, types: ['node'],
  }, include: ['app', 'components', 'lib', 'deployment/*.ts', 'deployment/*.tsx'],
}, null, 2) + '\n');

let notices = '# Third-party notices\n\nRuntime assets are bundled locally.\n';
for (const name of ['react', 'react-dom', 'scheduler', 'lucide-react', 'tailwindcss']) {
  const dir = join(project, 'node_modules', name);
  const files = await readdir(dir);
  const filename = files.find(f => /^LICENSE(?:\.|$)/i.test(f));
  if (filename) notices += `\n## ${name}\n\n${await readFile(join(dir, filename), 'utf8')}\n`;
}
await writeFile(join(output, 'THIRD_PARTY_NOTICES.md'), notices);

const snapshots = {};
for (const name of ['market', 'history-nasdaq', 'history-sp500', 'decision-history-nasdaq', 'decision-history-sp500', 'volatility']) {
  const data = JSON.parse(await readFile(join(output, 'public/data', `${name}.json`), 'utf8'));
  snapshots[name] = { fetchedAt: data.fetchedAt, records: data.rows?.length ?? data.quotes?.length ?? data.series?.reduce((sum, series) => sum + series.history.length, 0), coverage: data.coverage ?? data.series?.map(series => ({ symbol: series.symbol, ...series.coverage })) };
}
for (const id of ['sp', 'ndx']) {
  const { fetchedAt, trailing, forward, dailyTrailing } = JSON.parse(await readFile(join(output, 'public/data', 'valuation-' + id + '.json'), 'utf8'));
  snapshots['valuation-' + id] = { fetchedAt, series: [trailing, forward, dailyTrailing].filter(Boolean).map(track => ({ basis: track.basis, records: track.history.length, start: track.history[0]?.date, end: track.history.at(-1)?.date })) };
}
await writeFile(join(output, 'release-info.json'), JSON.stringify({
  builtAt: new Date().toISOString(), hostingStatus: 'prepared_not_deployed',
  runtime: 'Node.js >=22.13.0; no npm install required to run',
  data: snapshots,
}, null, 2) + '\n');

async function checksums(dir, prefix = '') {
  const lines = [];
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const name = `${prefix}${item.name}`;
    if (item.isDirectory()) lines.push(...await checksums(join(dir, item.name), `${name}/`));
    else if (item.isFile() && name !== 'SHA256SUMS') {
      lines.push(`${createHash('sha256').update(await readFile(join(dir, item.name))).digest('hex')}  ${name}`);
    }
  }
  return lines;
}
await writeFile(join(output, 'SHA256SUMS'), (await checksums(output)).sort().join('\n') + '\n');
console.log(JSON.stringify({ output, runtimeDependencies: 0, status: 'portable_build_ready' }));
