'use strict';

/**
 * Fast Keyset-Paginated Mirror: Primary Supabase -> Secondary Supabase
 * Mirrors vf_matches, vf_prematch_odds, api_keys, patterns, pattern_scores, user_bookings.
 * Never hardcodes secret keys; reads from environment / .env.local.
 */

const fs = require('fs');
const path = require('path');

function loadEnvFile(p) {
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
    }
  }
}
loadEnvFile(path.resolve(__dirname, '..', '.env.local'));

const SRC_URL = (process.env.SUPABASE_URL || 'https://tesmnrvuaqgpjcnqohsc.supabase.co').replace(/\/+$/, '');
const SRC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const DST_URL = (process.env.SECONDARY_SUPABASE_URL || 'https://pyvyvhbrnqzyjxiglohf.supabase.co').replace(/\/+$/, '');
const DST_KEY = process.env.SECONDARY_SUPABASE_SERVICE_ROLE_KEY || '';

if (!SRC_KEY || !DST_KEY) {
  console.error('Missing SRC_KEY or DST_KEY');
  process.exit(1);
}

async function fetchWithRetry(url, opts, retries = 4) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(45000) });
      if (r.ok) return r;
      const txt = await r.text().catch(() => '');
      if (r.status >= 500 || r.status === 429) {
        if (attempt < retries) {
          await new Promise((res) => setTimeout(res, 1000 * attempt));
          continue;
        }
      }
      throw new Error(`HTTP ${r.status}: ${txt.slice(0, 260)}`);
    } catch (e) {
      if (attempt < retries) {
        await new Promise((res) => setTimeout(res, 1000 * attempt));
        continue;
      }
      throw e;
    }
  }
}

async function upsertChunks(table, rows, onConflict) {
  if (!rows.length) return 0;
  const CHUNK = 500;
  const tasks = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    tasks.push(
      fetchWithRetry(`${DST_URL}/rest/v1/${table}?on_conflict=${onConflict}`, {
        method: 'POST',
        headers: {
          apikey: DST_KEY,
          Authorization: `Bearer ${DST_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(slice),
      }),
    );
  }
  await Promise.all(tasks);
  return rows.length;
}

async function getCount(url, key, table) {
  const r = await fetchWithRetry(`${url}/rest/v1/${table}?select=*&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: 'count=exact' },
  });
  return r.headers.get('content-range') || '?';
}

async function mirrorTableKeyset({ table, keyCol, onConflict, stripCols = [], pageSize = 1000 }) {
  const srcCount = await getCount(SRC_URL, SRC_KEY, table);
  console.log(`\n[Mirror] Starting ${table} (source: ${srcCount})...`);

  let lastKey = null;
  let total = 0;
  const t0 = Date.now();

  while (true) {
    const filter = lastKey !== null ? `&${keyCol}=gt.${encodeURIComponent(String(lastKey))}` : '';
    const url = `${SRC_URL}/rest/v1/${table}?select=*&order=${keyCol}.asc&limit=${pageSize}${filter}`;
    const r = await fetchWithRetry(url, {
      headers: { apikey: SRC_KEY, Authorization: `Bearer ${SRC_KEY}` },
    });
    const batch = await r.json();
    if (!Array.isArray(batch) || batch.length === 0) break;

    lastKey = batch[batch.length - 1][keyCol];

    const cleaned =
      stripCols.length > 0
        ? batch.map((row) => {
            const copy = { ...row };
            for (const c of stripCols) delete copy[c];
            return copy;
          })
        : batch;

    await upsertChunks(table, cleaned, onConflict);
    total += batch.length;

    if (total % 25000 === 0 || batch.length < pageSize) {
      const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`  [${table}] Mirrored ${total} rows (${elapsed}s)`);
    }
    if (batch.length < pageSize) break;
  }

  const dstCount = await getCount(DST_URL, DST_KEY, table);
  console.log(`[Mirror] Finished ${table}: sent ${total} | destination count = ${dstCount}`);
  return { table, sent: total, dstCount };
}

async function main() {
  // 1. Mirror vf_matches first (vf_prematch_odds has FK to vf_matches.fixture_key)
  await mirrorTableKeyset({
    table: 'vf_matches',
    keyCol: 'fixture_key',
    onConflict: 'fixture_key',
    pageSize: 1000,
  });

  // 2. Mirror vf_prematch_odds (strip generated column is_prematch and serial id)
  await mirrorTableKeyset({
    table: 'vf_prematch_odds',
    keyCol: 'id',
    onConflict: 'fixture_key,captured_at,source',
    stripCols: ['id', 'is_prematch'],
    pageSize: 1000,
  });

  // 3. Mirror smaller operational tables if they exist & have rows
  const extras = [
    { table: 'api_keys', keyCol: 'id', onConflict: 'id' },
    { table: 'user_bookings', keyCol: 'id', onConflict: 'id' },
    { table: 'patterns', keyCol: 'id', onConflict: 'id' },
    { table: 'pattern_scores', keyCol: 'id', onConflict: 'id' },
  ];
  for (const cfg of extras) {
    try {
      await mirrorTableKeyset({ ...cfg, pageSize: 500 });
    } catch (e) {
      console.log(`  [Skip ${cfg.table}] ${e.message.slice(0, 120)}`);
    }
  }

  console.log('\n=== FINAL BALANCE CHECK ===');
  for (const tbl of ['vf_matches', 'vf_prematch_odds']) {
    const [c1, c2] = await Promise.all([
      getCount(SRC_URL, SRC_KEY, tbl),
      getCount(DST_URL, DST_KEY, tbl),
    ]);
    console.log(`  ${tbl.padEnd(18)} | tesmnrvuaqgpjcnqohsc: ${c1} | pyvyvhbrnqzyjxiglohf: ${c2}`);
  }
}

main().catch((err) => {
  console.error('[Mirror] Fatal:', err);
  process.exit(1);
});
