#!/usr/bin/env node
/**
 * Aviso de deriva del catálogo: compara las fichas del código
 * (`lib/data/propertyCatalog.ts`) con `public.properties` en Supabase.
 *
 * No bloquea nada por defecto: el deploy lo corre como aviso. Si cambiaron
 * precios, títulos o estados en el código y no se volvió a correr
 * `npm run cargar:catalogo -- --aplicar`, este chequeo lo dice.
 *
 *   npm run check:catalogo            # aviso (siempre sale 0 si hay conexión)
 *   npm run check:catalogo -- --strict  # sale 1 si hay deriva
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { catalogRows, loadCatalog } from './cargar-catalogo.mjs';
import { classifySupabaseUrl, readEnvContent } from './check-auth-config.mjs';
import { redactSecrets, runQuery } from './db-push.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = path.join(ROOT, '.env.local');

function readEnv() {
  const fromFile = existsSync(ENV_FILE) ? readEnvContent(readFileSync(ENV_FILE, 'utf8')) : {};
  return (key) => process.env[key] || fromFile[key] || null;
}

/**
 * Compara filas esperadas (catálogo) con las de la base.
 * @param {{ id: string, title: string, price: number, status: string }[]} expected
 * @param {{ id: string, title?: string, price?: number | string, status?: string }[]} actual
 */
export function compareCatalog(expected, actual) {
  const byId = new Map(actual.map((row) => [row.id, row]));
  const missing = [];
  const changed = [];
  for (const row of expected) {
    const found = byId.get(row.id);
    if (!found) {
      missing.push(row.id);
      continue;
    }
    if (
      (found.title != null && found.title !== row.title) ||
      (found.status != null && found.status !== row.status) ||
      (found.price != null && Number(found.price) !== Number(row.price))
    ) {
      changed.push(row.id);
    }
  }
  return { missing, changed, total: expected.length };
}

/**
 * Chequeo para el release: nunca lanza y nunca bloquea.
 * @returns {Promise<{ warning: string | null, message: string }>}
 */
export async function catalogDriftAdvisory({ env = readEnv(), query = runQuery } = {}) {
  try {
    const urlCheck = classifySupabaseUrl(env('NEXT_PUBLIC_SUPABASE_URL'));
    const ref = env('SUPABASE_PROJECT_REF') || (urlCheck.ok ? urlCheck.ref : null);
    const token = env('SUPABASE_ACCESS_TOKEN');
    if (!ref || !token) {
      return { warning: null, message: 'Catálogo: sin token de Supabase, no se comparó con la base.' };
    }
    const rows = catalogRows(loadCatalog().properties);
    const result = await query({
      ref,
      token,
      query: 'SELECT id, title, price::text AS price, status FROM public.properties;',
    });
    if (!result.ok) {
      return { warning: null, message: 'Catálogo: no se pudo leer la base para comparar.' };
    }
    const { missing, changed, total } = compareCatalog(rows, result.rows);
    if (missing.length || changed.length) {
      return {
        warning:
          `Catálogo: ${missing.length} ficha(s) faltan en la base y ${changed.length} cambiaron respecto al código. ` +
          'Corré `npm run cargar:catalogo -- --aplicar` si el cambio del catálogo debe llegar a producción.',
        message: '',
      };
    }
    return { warning: null, message: `Catálogo: las ${total} fichas del código coinciden con la base.` };
  } catch (error) {
    return {
      warning: null,
      message: `Catálogo: no se comparó con la base (${redactSecrets(error instanceof Error ? error.message : error)}).`,
    };
  }
}

async function main() {
  const strict = process.argv.includes('--strict');
  const env = readEnv();
  const urlCheck = classifySupabaseUrl(env('NEXT_PUBLIC_SUPABASE_URL'));
  const ref = env('SUPABASE_PROJECT_REF') || (urlCheck.ok ? urlCheck.ref : null);
  const token = env('SUPABASE_ACCESS_TOKEN');
  if (!ref || !token) {
    console.error('✗ `check:catalogo` necesita SUPABASE_ACCESS_TOKEN y NEXT_PUBLIC_SUPABASE_URL (o --ref).');
    process.exitCode = strict ? 1 : 0;
    return;
  }
  const rows = catalogRows(loadCatalog().properties);
  const result = await runQuery({
    ref,
    token,
    query: 'SELECT id, title, price::text AS price, status FROM public.properties;',
  });
  if (!result.ok) {
    console.error(`✗ No se pudo leer la base: ${redactSecrets(result.error)}`);
    process.exitCode = strict ? 1 : 0;
    return;
  }
  const { missing, changed, total } = compareCatalog(rows, result.rows);
  console.log('');
  console.log('== Catálogo del código vs public.properties ==');
  console.log(`  Fichas en el catálogo: ${total}`);
  console.log(`  Faltan en la base:     ${missing.length}`);
  console.log(`  Cambiaron:             ${changed.length}`);
  if (missing.length || changed.length) {
    console.log('  → Corre `npm run cargar:catalogo -- --aplicar` si el cambio debe llegar a producción.');
    if (strict) process.exitCode = 1;
  } else {
    console.log('  ✓ Coinciden.');
  }
  console.log('');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    console.error(`✗ ${redactSecrets(error instanceof Error ? error.message : error)}`);
    process.exitCode = 1;
  });
}
