/**
 * Harness de pruebas: PostgreSQL real (D6).
 * - Usa la BD indicada por el entorno (por defecto la BD de prueba local).
 * - `resetSchema()` deja el esquema limpio con seed; `truncate()` limpia
 *   datos entre pruebas sin tocar el esquema.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadConfig } from '../../src/config/env.js';
import { createPool, closePool } from '../../src/db.js';
import { hashApiKey } from '../../src/crypto/apiKey.js';
import { hashPayload } from '../../src/crypto/certificateHash.js';

// NOTA: este helper NO importa scripts/*.js (hacen `import 'dotenv/config'`,
// que sobrescribiría estas variables por defecto antes de que se evalúen).
// Los tests siempre usan la BD de prueba salvo que el entorno lo indique.
process.env.PGHOST ??= '127.0.0.1';
process.env.PGPORT ??= '5433';
process.env.PGDATABASE ??= 'clean_test';
process.env.PGUSER ??= 'clean';
process.env.PGPASSWORD ??= '';
process.env.PGSSLMODE ??= 'disable';
process.env.DB_POOL_MAX ??= '10';
process.env.NODE_ENV ??= 'test';

let poolPromise = null;

const schemaPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../sql/schema.sql',
);

/** Aplica sql/schema.sql sin pasar por scripts/ (que cargan .env). */
async function applySchema(pool) {
  const sql = await readFile(schemaPath, 'utf8');
  await pool.query(sql);
}

export function getPool() {
  if (!poolPromise) {
    poolPromise = Promise.resolve(createPool(loadConfig()));
  }
  return poolPromise;
}

export async function resetSchema() {
  const pool = await getPool();
  await pool.query('DROP SCHEMA public CASCADE');
  await pool.query('CREATE SCHEMA public');
  await applySchema(pool);
}

export async function truncate() {
  const pool = await getPool();
  await pool.query(
    `TRUNCATE TABLE certificado, hardware_info, sanitizacion, operador,
                    planta, licencia, empresa
     RESTART IDENTITY CASCADE`,
  );
}

export async function shutdown() {
  if (poolPromise) {
    const pool = await poolPromise;
    await closePool(pool);
    poolPromise = null;
  }
}

/* --------------------------- seeds de prueba --------------------------- */

export async function seedEmpresa(nombre = 'EMPRESA TEST') {
  const pool = await getPool();
  const result = await pool.query(
    'INSERT INTO empresa (nombre) VALUES ($1) RETURNING id, nombre',
    [nombre],
  );
  return result.rows[0];
}

export async function seedLicencia({
  empresaId,
  apiKey = 'TEST-KEY-0123456789abcdef0123456789',
  creditos = 10,
  estado = 'ACTIVA',
  expiraAt = null,
  pepper,
} = {}) {
  const pool = await getPool();
  const result = await pool.query(
    `INSERT INTO licencia (empresa_id, api_key_hash, creditos, estado, expira_at)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, empresa_id, api_key_hash, creditos, estado, expira_at`,
    [empresaId, hashApiKey(apiKey, pepper), creditos, estado, expiraAt],
  );
  return { ...result.rows[0], apiKey };
}

export async function seedPlanta({ empresaId, nombre = 'PLANTA TEST' } = {}) {
  const pool = await getPool();
  const result = await pool.query(
    'INSERT INTO planta (empresa_id, nombre) VALUES ($1, $2) RETURNING id, nombre',
    [empresaId, nombre],
  );
  return result.rows[0];
}

export async function seedOperador({ plantaId, nombre = 'OPERADOR TEST' } = {}) {
  const pool = await getPool();
  const result = await pool.query(
    'INSERT INTO operador (planta_id, nombre) VALUES ($1, $2) RETURNING id, nombre',
    [plantaId, nombre],
  );
  return result.rows[0];
}

/* ------------------------- certificados de prueba ------------------------ */

export function buildCertificate({
  uuid = crypto.randomUUID(),
  sanitizacionUuid = crypto.randomUUID(),
  licenciaId,
  operadorId,
  plantaId,
  metodo = 'NVME_FORMAT',
  origen = 'OFFLINE',
  inicioAt = '2026-12-30T10:00:00.000Z',
  finAt = '2026-12-30T10:05:00.000Z',
  hardware = {
    tipoDisco: 'NVME',
    fabricante: 'Samsung',
    modelo: 'SSD 990 PRO',
    serial: 'S6PKNX0T123456',
    capacidadBytes: 1000204886016,
    firmware: '4B2QJXD7',
    telemetria: { smart: { media_errors: 0 }, nvme_ver: '1.4' },
  },
  payloadOverrides = {},
} = {}) {
  const payload = {
    version: '2.0',
    sanitizacion_uuid: sanitizacionUuid,
    certificado_uuid: uuid,
    licencia_id: licenciaId,
    operador_id: operadorId,
    planta_id: plantaId,
    metodo,
    origen,
    inicio: inicioAt,
    fin: finAt,
    disco: {
      tipo: hardware.tipoDisco,
      modelo: hardware.modelo,
      serial: hardware.serial,
      capacidad_bytes: hardware.capacidadBytes,
    },
    ...payloadOverrides,
  };
  return {
    uuid,
    sanitizacionUuid,
    licenciaId,
    operadorId,
    plantaId,
    metodo,
    origen,
    inicioAt,
    finAt,
    hardware,
    payload,
    hashSha256: hashPayload(payload),
  };
}

export { hashApiKey, hashPayload };
