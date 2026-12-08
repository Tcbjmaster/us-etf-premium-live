import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { getNdxValuation } from '../lib/valuation-ndx.ts';

const target = new URL('../public/data/valuation-ndx.json', import.meta.url);
const result = await getNdxValuation();
if (result.stale) throw new Error(result.warnings.join(' '));

let previous;
try {
  previous = JSON.parse(await readFile(target, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

for (const key of ['trailing', 'dailyTrailing', 'forward']) {
  const track = result[key];
  const old = previous?.[key];
  if (!old?.history?.length) continue;
  if (old.id !== track.id) throw new Error(`${key}: methodology changed; archive requires review`);
  const byDate = new Map(old.history.map(row => [row.date, row]));
  for (const row of track.history) byDate.set(row.date, row);
  track.history = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

const temporary = new URL(`${target.href}.${randomUUID()}.tmp`);
try {
  await writeFile(temporary, JSON.stringify(result));
  await rename(temporary, target);
} finally {
  await rm(temporary, { force: true });
}
for (const { id, history } of [result.trailing, result.dailyTrailing, result.forward]) {
  console.log(`${id}: ${history.length} dated observations, ${history[0].date} to ${history.at(-1).date}`);
}
