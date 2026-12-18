#!/usr/bin/env node
/**
 * Carga el catálogo nacional (`lib/data/propertyCatalog.ts`, 4.186 fichas) en
 * `public.properties` para que la portada y `/api/properties` lean de la base
 * (RPC `search_properties_catalog`) en vez de caer al catálogo del build.
 *
 * Es aditivo e idempotente: inserta con `ON CONFLICT (id) DO NOTHING`, así que
 * una segunda pasada no duplica ni pisa cambios hechos desde el panel.
 *
 * El id de cada fila es el uuid v5 (RFC 4122) de
 * `https://rix7.cl/catalogo/<id-del-catálogo>` con el namespace URL, el mismo
 * esquema que ya usa `supabase/seed.sql` para las 35 fichas de corredoras.
 *
 * Uso:
 *   npm run cargar:catalogo                          # simulación: no toca la base
 *   npm run cargar:catalogo -- --sql ruta.sql        # además escribe el SQL
 *   npm run cargar:catalogo -- --aplicar             # carga en Supabase (Management API)
 *
 * `--aplicar` necesita `SUPABASE_ACCESS_TOKEN` y `NEXT_PUBLIC_SUPABASE_URL` en
 * `.env.local` (o en el entorno). Verifica antes que las corredoras usadas por
 * el catálogo existan en `public.partners` y después consulta el RPC para
 * confirmar que la base ya responde el catálogo completo.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { classifySupabaseUrl, readEnvContent } from './check-auth-config.mjs';
import { redactSecrets, runQuery } from './db-push.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = path.join(ROOT, '.env.local');

/** Fecha base para las fichas sin `created_at`: orden estable y anterior a las manuales. */
const FALLBACK_CREATED_AT = '2026-06-01T00:00:00.000Z';

const REQUIRED_FIELDS = [
  'id', 'title', 'description', 'price', 'property_type', 'status', 'bedrooms',
  'bathrooms', 'area_sqm', 'parking_spots', 'year_built', 'address', 'city',
  'state', 'zip_code', 'images', 'features', 'lat', 'lng',
  'agent_name', 'agent_email', 'agent_phone',
];

function loadTsModule(file, deps = {}) {
  const source = readFileSync(file, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const module = { exports: {} };
  const require = (id) => {
    if (deps[id]) return deps[id];
    throw new Error(`Dependencia no provista al cargar el catálogo: ${id}`);
  };
  new Function('require', 'module', 'exports', output)(require, module, module.exports);
  return module.exports;
}

// El uuid v5 de cada ficha vive en un solo lugar (`propertyRows.ts`), que también
// usa el sitemap: así la carga y la deduplicación no pueden discrepar.
const { catalogPropertyUuid } = loadTsModule(path.join(ROOT, 'lib/data/propertyRows.ts'), {
  'node:crypto': { createHash },
});

/** Lee el catálogo tal como está en el código (`MANUAL_PROPERTIES` + `SAMPLE_PROPERTIES`). */
let cachedCatalog = null;

export function loadCatalog() {
  if (cachedCatalog) return cachedCatalog;
  const sample = loadTsModule(path.join(ROOT, 'lib/data/sampleProperties.ts'));
  const catalog = loadTsModule(path.join(ROOT, 'lib/data/propertyCatalog.ts'), {
    '@/lib/data/sampleProperties': sample,
    '@/lib/types/property': {},
  });
  cachedCatalog = {
    manualCount: catalog.MANUAL_PROPERTIES.length,
    sampleCount: sample.SAMPLE_PROPERTIES.length,
    properties: catalog.ALL_PROPERTIES,
  };
  return cachedCatalog;
}

/**
 * Convierte las propiedades del catálogo en filas de `public.properties`.
 *
 * `privates` y `featured` no tienen columna y se omiten. Las que no traen
 * `created_at` reciben una fecha determinista anterior a las manuales y en el
 * mismo orden del catálogo, para que `ORDER BY created_at DESC` no cambie el
 * orden de la portada ni el reparto de páginas.
 */
export function catalogRows(properties, { fallbackBase = FALLBACK_CREATED_AT } = {}) {
  const seen = new Set();
  const baseMs = Date.parse(fallbackBase);
  const rows = properties.map((property, index) => {
    for (const field of REQUIRED_FIELDS) {
      if (property[field] === undefined || property[field] === null) {
        throw new Error(`La propiedad ${property.id ?? `#${index}`} no tiene ${field}.`);
      }
    }
    if (!Number.isFinite(property.lat) || !Number.isFinite(property.lng)) {
      throw new Error(`La propiedad ${property.id} tiene coordenadas inválidas.`);
    }
    if (!Number.isFinite(property.price) || !Number.isFinite(property.area_sqm)) {
      throw new Error(`La propiedad ${property.id} tiene precio o superficie inválidos.`);
    }
    const id = catalogPropertyUuid(property.id);
    if (seen.has(id)) throw new Error(`Id de catálogo repetido: ${property.id}`);
    seen.add(id);
    return {
      id,
      title: property.title,
      description: property.description ?? '',
      price: property.price,
      property_type: property.property_type,
      status: property.status,
      bedrooms: property.bedrooms,
      bathrooms: property.bathrooms,
      area_sqm: property.area_sqm,
      parking_spots: property.parking_spots,
      year_built: property.year_built ?? null,
      address: property.address,
      city: property.city,
      state: property.state ?? null,
      zip_code: property.zip_code ?? null,
      images: Array.isArray(property.images) ? property.images : [],
      features: Array.isArray(property.features) ? property.features : [],
      lng: property.lng,
      lat: property.lat,
      agent_name: property.agent_name ?? null,
      agent_email: property.agent_email ?? null,
      agent_phone: property.agent_phone ?? null,
      agent_avatar: property.agent_avatar ?? null,
      video_url: property.video_url ?? null,
      video_poster: property.video_poster ?? null,
      partner_id: property.partner_id ?? null,
      created_at: property.created_at ?? new Date(baseMs - index * 1000).toISOString(),
    };
  });
  return rows;
}

/** Columnas del catálogo que se actualizan cuando ya existe la fila. */
const UPDATE_COLUMNS = [
  'title', 'description', 'price', 'property_type', 'status', 'bedrooms', 'bathrooms',
  'area_sqm', 'parking_spots', 'year_built', 'address', 'city', 'state', 'zip_code',
  'images', 'features', 'location', 'agent_name', 'agent_email', 'agent_phone', 'agent_avatar',
  'video_url', 'video_poster', 'partner_id',
];

/**
 * SQL del catálogo. Con `update: false` (por defecto) inserta y ignora las filas
 * que ya existen (`DO NOTHING`). Con `update: true` actualiza las columnas del
 * catálogo de las filas existentes (`DO UPDATE`), sin tocar `created_at`: esa
 * fecha conserva el orden de la portada y `updated_at` registra el cambio. Ojo:
 * pisa cambios hechos a mano en esas columnas sobre fichas del catálogo.
 */
export function buildCatalogSql(rows, { update = false } = {}) {
  const json = JSON.stringify(rows);
  let tag = 'catalogo';
  while (json.includes(`$${tag}$`)) tag += 'x';
  const conflict = update
    ? [
        'ON CONFLICT (id) DO UPDATE SET',
        `  ${UPDATE_COLUMNS.map((col) => `${col} = EXCLUDED.${col}`).join(',\n  ')},`,
        "  updated_at = timezone('utc', now());",
      ]
    : ['ON CONFLICT (id) DO NOTHING;'];
  return [
    '-- Catálogo nacional Rix7 → public.properties (generado por scripts/cargar-catalogo.mjs)',
    'SET search_path = public, extensions;',
    'INSERT INTO public.properties (',
    '  id, title, description, price, property_type, status, bedrooms, bathrooms,',
    '  area_sqm, parking_spots, year_built, address, city, state, zip_code,',
    '  images, features, location, agent_name, agent_email, agent_phone, agent_avatar,',
    '  video_url, video_poster, partner_id, created_at',
    ')',
    'SELECT',
    '  x.id, x.title, x.description, x.price, x.property_type, x.status, x.bedrooms, x.bathrooms,',
    '  x.area_sqm, x.parking_spots, x.year_built, x.address, x.city, x.state, x.zip_code,',
    '  COALESCE(ARRAY(SELECT jsonb_array_elements_text(x.images)), ARRAY[]::text[]),',
    '  COALESCE(ARRAY(SELECT jsonb_array_elements_text(x.features)), ARRAY[]::text[]),',
    '  ST_SetSRID(ST_MakePoint(x.lng, x.lat), 4326)::geography,',
    '  x.agent_name, x.agent_email, x.agent_phone, x.agent_avatar,',
    '  x.video_url, x.video_poster, x.partner_id, x.created_at',
    `FROM jsonb_to_recordset($${tag}$${json}$${tag}$::jsonb) AS x(`,
    '  id uuid, title text, description text, price numeric, property_type text,',
    '  status text, bedrooms integer, bathrooms numeric, area_sqm numeric,',
    '  parking_spots integer, year_built integer, address text, city text, state text,',
    '  zip_code text, images jsonb, features jsonb, lng double precision, lat double precision,',
    '  agent_name text, agent_email text, agent_phone text, agent_avatar text,',
    '  video_url text, video_poster text, partner_id text, created_at timestamptz',
    ')',
    ...conflict,
    '',
  ].join('\n');
}

/** SQL de carga: un solo INSERT atómico con `ON CONFLICT (id) DO NOTHING`. */
export function buildInsertSql(rows) {
  return buildCatalogSql(rows, { update: false });
}

function summarize(rows) {
  const partners = new Set(rows.map((row) => row.partner_id).filter(Boolean));
  const insideContinental = rows.filter((row) => row.lng >= -76 && row.lng <= -66 && row.lat >= -56 && row.lat <= -17).length;
  return {
    total: rows.length,
    outsideContinental: rows.length - insideContinental,
    partners: [...partners].sort(),
    withPartner: rows.filter((row) => row.partner_id).length,
  };
}

function readEnv() {
  const fromFile = existsSync(ENV_FILE) ? readEnvContent(readFileSync(ENV_FILE, 'utf8')) : {};
  return (key) => process.env[key] || fromFile[key] || null;
}

function sqlLiteral(text) {
  return `'${String(text).replace(/'/g, "''")}'`;
}

async function preflight({ ref, token, partners }) {
  const partnerSql = `SELECT id FROM public.partners WHERE id IN (${partners.map(sqlLiteral).join(', ')}) ORDER BY id;`;
  const partnerResult = await runQuery({ ref, token, query: partnerSql });
  if (!partnerResult.ok) return { ok: false, error: `No se pudieron leer las corredoras: ${partnerResult.error}` };
  const present = new Set(partnerResult.rows.map((row) => row.id));
  const missing = partners.filter((id) => !present.has(id));
  if (missing.length) {
    return { ok: false, error: `Faltan corredoras en public.partners: ${missing.join(', ')}. No se cargó nada.` };
  }

  const countResult = await runQuery({ ref, token, query: 'SELECT count(*)::int AS total FROM public.properties;' });
  if (!countResult.ok) return { ok: false, error: `No se pudo contar public.properties: ${countResult.error}` };
  const before = Number(countResult.rows[0]?.total ?? 0);
  return { ok: true, before, partners };
}

async function verify({ ref, token, url, anonKey, expected }) {
  const countResult = await runQuery({ ref, token, query: 'SELECT count(*)::int AS total FROM public.properties;' });
  const total = countResult.ok ? Number(countResult.rows[0]?.total ?? 0) : null;
  console.log(`  · Filas en public.properties: ${total ?? 'no se pudo leer'}`);

  if (url && anonKey) {
    try {
      const res = await fetch(`${url}/rest/v1/rpc/search_properties_catalog`, {
        method: 'POST',
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_operation: 'all', p_limit: 1 }),
      });
      const data = await res.json();
      if (res.ok && data && typeof data === 'object') {
        console.log(`  · RPC search_properties_catalog: catalog_size=${data.catalog_size} · total=${data.total} · ${JSON.stringify(data.operation_counts)}`);
        if (data.catalog_size !== expected) {
          console.log(`  ! El RPC ve ${data.catalog_size} de ${expected} fichas esperadas. Si son ${expected - 36}, falta aplicar la migración 0044 (recuadro completo de Chile): npm run db:push`);
        }
      } else {
        console.log(`  ! El RPC no respondió como se esperaba (HTTP ${res.status}): ${JSON.stringify(data).slice(0, 200)}`);
      }
    } catch (error) {
      console.log(`  ! No se pudo consultar el RPC: ${error instanceof Error ? error.message : error}`);
    }
  }
}

function usage() {
  console.log([
    '',
    'Carga el catálogo nacional en public.properties (aditivo e idempotente).',
    '',
    '  npm run cargar:catalogo                   # simulación: no toca la base',
    '  npm run cargar:catalogo -- --sql out.sql  # además escribe el SQL',
    '  npm run cargar:catalogo -- --aplicar      # carga con la Management API',
    '  npm run cargar:catalogo -- --actualizar --aplicar  # además actualiza las filas que cambiaron',
    '',
    'Opciones: --aplicar · --actualizar · --sql <ruta> · --ref <ref> · --help',
    '',
  ].join('\n'));
}

export function parseArgs(argv) {
  const args = { apply: false, update: false, sql: null, ref: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply' || arg === '--aplicar') args.apply = true;
    else if (arg === '--actualizar' || arg === '--update') args.update = true;
    else if (arg === '--sql') args.sql = argv[++i] ?? null;
    else if (arg.startsWith('--sql=')) args.sql = arg.slice('--sql='.length);
    else if (arg === '--ref') args.ref = argv[++i] ?? null;
    else if (arg.startsWith('--ref=')) args.ref = arg.slice('--ref='.length);
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return usage();

  const catalog = loadCatalog();
  const rows = catalogRows(catalog.properties);
  const sql = buildCatalogSql(rows, { update: args.update });
  const summary = summarize(rows);

  console.log('');
  console.log('== Catálogo nacional → Supabase ==');
  console.log('');
  console.log(`  Catálogo: ${summary.total} fichas (${catalog.manualCount} manuales + ${catalog.sampleCount} generadas)`);
  console.log(`  Uuids v5 únicos: ${new Set(rows.map((row) => row.id)).size}`);
  console.log(`  Con corredora: ${summary.withPartner} (${summary.partners.join(', ')})`);
  console.log(`  Fuera del Chile continental (incluidas por 0044): ${summary.outsideContinental}`);
  console.log(`  SQL generado: ${sql.length.toLocaleString('es-CL')} caracteres`);
  console.log('');

  if (args.sql) {
    const out = path.resolve(args.sql);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, sql, 'utf8');
    console.log(`  SQL escrito en ${path.relative(ROOT, out)}`);
    console.log('');
  }

  if (!args.apply) {
    console.log('  Simulación: no se escribió nada en la base.');
    console.log(args.update
      ? '  Para actualizar de verdad:  npm run cargar:catalogo -- --actualizar --aplicar'
      : '  Para cargar de verdad:  npm run cargar:catalogo -- --aplicar');
    console.log('  (antes conviene aplicar la migración 0044 con `npm run db:push`)');
    console.log('');
    return;
  }

  const env = readEnv();
  const url = env('NEXT_PUBLIC_SUPABASE_URL');
  const anonKey = env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  const token = env('SUPABASE_ACCESS_TOKEN');
  const urlCheck = classifySupabaseUrl(url);
  const ref = args.ref || env('SUPABASE_PROJECT_REF') || (urlCheck.ok ? urlCheck.ref : null);
  if (!ref || !token) {
    console.error('✗ `--aplicar` necesita SUPABASE_ACCESS_TOKEN y la URL del proyecto (NEXT_PUBLIC_SUPABASE_URL).');
    console.error('  Sin token:  npm run cargar:catalogo -- --sql .deploy-tmp/catalogo.sql  y pegalo en el SQL Editor.');
    process.exitCode = 1;
    return;
  }

  console.log(`  Proyecto: ${ref}`);
  const check = await preflight({ ref, token, partners: summary.partners });
  if (!check.ok) {
    console.error(`✗ ${redactSecrets(check.error)}`);
    process.exitCode = 1;
    return;
  }
  console.log(`  Filas antes de cargar: ${check.before}`);
  console.log('');

  // La Management API rechaza cuerpos demasiado grandes (HTTP 413), así que la
  // carga se hace por lotes. Cada lote sigue siendo idempotente (ON CONFLICT).
  const BATCH_SIZE = 250;
  const totalBatches = Math.ceil(rows.length / BATCH_SIZE);
  console.log(`  · Lotes: ${totalBatches} de hasta ${BATCH_SIZE} fichas.`);
  for (let batch = 0; batch < totalBatches; batch += 1) {
    const batchSql = buildCatalogSql(rows.slice(batch * BATCH_SIZE, (batch + 1) * BATCH_SIZE), {
      update: args.update,
    });
    const result = await runQuery({ ref, token, query: batchSql });
    if (!result.ok) {
      console.error(`✗ Lote ${batch + 1}/${totalBatches} falló: ${redactSecrets(result.error)}`);
      console.error('  La carga es idempotente: vuelve a ejecutar `npm run cargar:catalogo -- --aplicar`.');
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`\r  · Lote ${batch + 1}/${totalBatches} cargado`);
  }
  process.stdout.write('\n');
  console.log(args.update
    ? '  ✓ Carga ejecutada (ON CONFLICT DO UPDATE: filas existentes actualizadas).'
    : '  ✓ Carga ejecutada (ON CONFLICT DO NOTHING).');
  await verify({ ref, token, url, anonKey, expected: summary.total });
  console.log('');
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  main().catch((error) => {
    console.error(`✗ ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  });
}
