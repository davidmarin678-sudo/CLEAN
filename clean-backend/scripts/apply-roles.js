#!/usr/bin/env node
/**
 * Aplica sql/roles.sql (roles y privilegios mínimos). Requiere superuser.
 * Uso: pnpm run db:roles
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadConfig } from '../src/config/env.js';
import { createPool, closePool } from '../src/db.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rolesPath = path.join(root, 'sql', 'roles.sql');

const config = loadConfig();
const pool = createPool(config);
try {
  const sql = await readFile(rolesPath, 'utf8');
  await pool.query(sql);
  console.log(`[roles] aplicados sobre ${config.database} (requiere superuser)`);
} finally {
  await closePool(pool);
}
