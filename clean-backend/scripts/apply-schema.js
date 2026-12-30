#!/usr/bin/env node
/**
 * Aplica sql/schema.sql (baseline idempotente) usando el rol de migraciones.
 * Uso: pnpm run db:schema
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadConfig } from '../src/config/env.js';
import { createPool, closePool } from '../src/db.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = path.join(root, 'sql', 'schema.sql');

export async function applySchema(pool) {
  const sql = await readFile(schemaPath, 'utf8');
  await pool.query(sql);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  const pool = createPool(config);
  try {
    await applySchema(pool);
    console.log(`[schema] aplicado sobre ${config.database}@${config.host}:${config.port}`);
  } finally {
    await closePool(pool);
  }
}
