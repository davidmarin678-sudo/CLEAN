/**
 * Ciclo de vida de las conexiones PostgreSQL (SRP: nada de lógica de negocio).
 * Único módulo que importa `pg`. Exporta:
 *  - createPool(config)      → pg.Pool con SSL/timeouts desde config
 *  - healthCheck(pool)       → SELECT 1
 *  - closePool(pool)         → cierre ordenado
 *  - withTransaction(pool, fn) → cliente transaccional con BEGIN/COMMIT/ROLLBACK
 */
import pg from 'pg';
import { loadConfig } from './config/env.js';

const { Pool } = pg;

export function createPool(config = loadConfig()) {
  const pool = new Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    ssl: config.ssl,
    max: config.poolMax,
    connectionTimeoutMillis: config.connectionTimeout,
    idleTimeoutMillis: 10000,
    statement_timeout: config.statementTimeout,
    query_timeout: config.statementTimeout,
  });

  // Los errores del pool no deben tumbar el proceso; se registran sin secretos.
  pool.on('error', (err) => {
    // eslint-disable-next-line no-console
    console.error('[db] error de pool:', err.message);
  });

  return pool;
}

export async function healthCheck(pool) {
  const result = await pool.query('SELECT 1 AS ok');
  return result.rows[0]?.ok === 1;
}

export async function closePool(pool) {
  if (pool && !pool._ended) {
    await pool.end();
  }
}

/** Reintenta solo errores transitorios de PostgreSQL (40P01 deadlock, 40001 serialización). */
const RETRYABLE_CODES = new Set(['40P01', '40001']);
const MAX_RETRIES = 2;

function isRetryable(err) {
  return err && RETRYABLE_CODES.has(err.code);
}

/**
 * Ejecuta `fn(client)` dentro de una transacción.
 * Garantiza ROLLBACK ante cualquier excepción y libera siempre el cliente.
 * Reintenta deadlock/serialización hasta MAX_RETRIES veces.
 */
export async function withTransaction(pool, fn) {
  let lastError;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* el rollback puede fallar si la conexión murió; se ignora */
      }
      lastError = err;
      if (!isRetryable(err) || attempt === MAX_RETRIES) {
        throw err;
      }
    } finally {
      client.release();
    }
  }
  throw lastError;
}

/** Fábrica por defecto para composition root y tests. */
export function defaultPool() {
  return createPool(loadConfig());
}
