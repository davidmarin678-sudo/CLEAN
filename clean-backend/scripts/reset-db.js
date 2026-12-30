#!/usr/bin/env node
/**
 * Reinicia el esquema de la base de datos (solo DESARROLLO/TEST).
 * Guardas: se niega a ejecutarse si NODE_ENV=production.
 * Uso: pnpm run db:reset
 */
import 'dotenv/config';
import { loadConfig } from '../src/config/env.js';
import { createPool, closePool } from '../src/db.js';
import { applySchema } from './apply-schema.js';

const config = loadConfig();
if (config.nodeEnv === 'production') {
  console.error('[reset] cancelado: NODE_ENV=production');
  process.exit(1);
}

const pool = createPool(config);
try {
  await pool.query('DROP SCHEMA public CASCADE');
  await pool.query('CREATE SCHEMA public');
  await applySchema(pool);
  console.log(`[reset] esquema reiniciado en ${config.database}`);
} finally {
  await closePool(pool);
}
