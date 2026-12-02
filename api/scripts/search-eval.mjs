#!/usr/bin/env node
/**
 * Evaluación del buscador de la tienda: lanza consultas de prueba contra
 * GET /storefront/search y comprueba el resultado esperado.
 *
 *   node scripts/search-eval.mjs --api=http://localhost:3000/api --store=tienda
 *
 * Tipos de expectativa (scripts/search-eval.json):
 *  - top1: el primer resultado contiene este texto.
 *  - top3: alguno de los 3 primeros contiene alguno de estos textos.
 *  - all3: los 3 primeros son de esa prenda (texto en el nombre), ajuste (fit) y/o color.
 *  - none: no debe haber resultados (consulta sin nada relevante).
 *  - code: el código de un diseño real lo devuelve primero (se elige solo).
 *  - catalogOnly: se omite al evaluar una tienda (producto que quizá no publica).
 *  - all3.n: cuántos primeros resultados se exigen (por defecto 3).
 */
import { readFileSync } from 'node:fs';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')),
);
const API = args.api ?? 'http://localhost:3000/api';
const STORE = args.store ?? '';
const cases = JSON.parse(
  readFileSync(new URL('./search-eval.json', import.meta.url), 'utf8'),
);

const fold = (s) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const has = (item, text) => fold(item.name).includes(fold(text));

async function search(q) {
  const url = new URL(`${API}/storefront/search`);
  url.searchParams.set('q', q);
  url.searchParams.set('limit', '10');
  if (STORE) url.searchParams.set('store', STORE);
  const t0 = performance.now();
  const res = await fetch(url);
  const ms = Math.round(performance.now() - t0);
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return { ...(await res.json()), ms };
}

// Un código real para la prueba de código exacto.
const list = await fetch(
  `${API}/storefront/designs?limit=5${STORE ? `&store=${STORE}` : ''}`,
).then((r) => r.json());
const sample = list.items?.find((i) => i.code);
if (sample) cases.push({ q: sample.code, top1: sample.name, kind: 'código' });

let pass = 0;
const latencies = [];
const run = STORE ? cases.filter((c) => !c.catalogOnly) : cases;
for (const c of run) {
  let r;
  try {
    r = await search(c.q);
  } catch (err) {
    console.log(`✗ ${c.q.padEnd(26)} ERROR ${err.message}`);
    continue;
  }
  latencies.push(r.ms);
  const items = r.items ?? [];
  const top3 = items.slice(0, 3);
  let ok;
  if (c.none) ok = items.length === 0;
  else if (c.top1) ok = !!items[0] && has(items[0], c.top1);
  else if (c.top3) ok = top3.some((i) => c.top3.some((t) => has(i, t)));
  else if (c.all3)
    ok =
      items.length >= (c.all3.n ?? 3) &&
      items.slice(0, c.all3.n ?? 3).every(
        (i) =>
          (!c.all3.product || has(i, c.all3.product)) &&
          (!c.all3.fit || i.fit === c.all3.fit) &&
          (!c.all3.color ||
            (i.colors ?? []).some((col) => fold(col.name) === fold(c.all3.color))),
      );
  if (ok) pass++;
  const shown = items
    .slice(0, 3)
    .map((i) => i.name.replace(/^(Camiseta Oversize|Blusón|Blusa Crop|Crop Top|Blusa|Mameluco)\s*/i, '').slice(0, 28))
    .join(' | ');
  console.log(
    `${ok ? '✓' : '✗'} ${c.q.padEnd(26)} ${String(r.total).padStart(3)} res ${String(r.ms).padStart(5)}ms  ${shown}`,
  );
}
latencies.sort((a, b) => a - b);
const p = (x) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * x))];
console.log(
  `\nAcierto: ${pass}/${run.length} (${Math.round((pass / run.length) * 100)} %) · latencia p50 ${p(0.5)}ms · p90 ${p(0.9)}ms`,
);
