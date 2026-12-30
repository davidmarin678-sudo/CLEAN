#!/usr/bin/env node
/**
 * Runner mínimo de migraciones versionadas (D5).
 *  - Si no existe `schema_migrations`, aplica el baseline (sql/schema.sql).
 *  - Aplica `sql/migrations/*.sql` en orden léxico, cada una en su propia
 *    transacción, y registra la versión aplicada.
 * Las migraciones ya aplicadas nunca se editan (append-only, OCP).
 * Uso: pnpm run db:migrate
 */
import 'dotenv/config';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadConfig } from '../src/config/env.js';
import { createPool, closePool, withTransaction } from '../src/db.js';
import { applySchema } from './apply-schema.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(root, 'sql', 'migrations');

async function ensureMigrationsTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

async function appliedVersions(pool) {
  const result = await pool.query('SELECT version FROM schema_migrations');
  return new Set(result.rows.map((row) => row.version));
}

export async function migrate(pool) {
  await ensureMigrationsTable(pool);
  const applied = await appliedVersions(pool);

  if (!applied.has('0000_baseline')) {
    await applySchema(pool);
    await pool.query(
      'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING',
      ['0000_baseline'],
    );
    applied.add('0000_baseline');
    console.log('[migrate] baseline (sql/schema.sql) aplicado');
  }

  const files = (await readdir(migrationsDir))
    .filter((name) => name.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    if (applied.has(version)) continue;
    const sql = await readFile(path.join(migrationsDir, file), 'utf8');
    await withTransaction(pool, async (client) => {
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING',
        [version],
      );
    });
    console.log(`[migrate] aplicada ${file}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  const pool = createPool(config);
  try {
    await migrate(pool);
    console.log('[migrate] esquema al día');
  } finally {
    await closePool(pool);
  }
}
