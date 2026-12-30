/**
 * QA-DB-001 / QA-DB-002 / QA-DB-010 / QA-DB-011
 * Integridad del esquema: bootstrap idempotente, restricciones, seed, índices.
 */
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  getPool,
  resetSchema,
  truncate,
  shutdown,
  seedEmpresa,
  seedLicencia,
  seedPlanta,
  seedOperador,
} from './helpers/db.js';

let pool;

before(async () => {
  pool = await getPool();
  await resetSchema();
});

beforeEach(truncate);
after(shutdown);

async function seedBase() {
  const empresa = await seedEmpresa();
  const licencia = await seedLicencia({ empresaId: empresa.id, creditos: 5 });
  const planta = await seedPlanta({ empresaId: empresa.id });
  const operador = await seedOperador({ plantaId: planta.id });
  return { empresa, licencia, planta, operador };
}

async function seedSanitizacion({ licencia, operador, planta, origen = 'ONLINE' } = {}) {
  const result = await pool.query(
    `INSERT INTO sanitizacion
       (uuid, licencia_id, operador_id, planta_id, metodo, estado, origen,
        inicio_at, fin_at, credito_consumido_at)
     VALUES ($1, $2, $3, $4, 'NVME_FORMAT', 'COMPLETADA', $5, now(), now(), now())
     RETURNING id, uuid`,
    [crypto.randomUUID(), licencia.id, operador.id, planta.id, origen],
  );
  const sanitizacion = result.rows[0];
  // Snapshot de hardware 1:1: la sanitización ya tiene su hardware_info.
  await pool.query(
    `INSERT INTO hardware_info (sanitizacion_id, tipo_disco, modelo)
     VALUES ($1, 'NVME', 'SSD TEST')`,
    [sanitizacion.id],
  );
  return sanitizacion;
}

test('QA-DB-001: sql/schema.sql se aplica dos veces sin error ni duplicados', async () => {
  // resetSchema ya lo aplicó una vez; aplicarlo otra vez debe ser inocuo.
  await resetSchema();

  const tables = await pool.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name`,
  );
  const names = tables.rows.map((row) => row.table_name);
  for (const expected of [
    'certificado',
    'empresa',
    'hardware_info',
    'licencia',
    'operador',
    'planta',
    'sanitizacion',
  ]) {
    assert.ok(names.includes(expected), `falta tabla ${expected}`);
  }

  const empresas = await pool.query('SELECT count(*)::int AS n FROM empresa');
  assert.equal(empresas.rows[0].n, 1, 'el seed debe crear una sola empresa');
});

test('QA-DB-010: seed idempotente (empresa/licencia de prueba)', async () => {
  await resetSchema();
  await resetSchema();

  const empresa = await pool.query(`SELECT count(*)::int AS n FROM empresa WHERE nombre = 'CLEAN DEMO'`);
  const licencia = await pool.query(
    `SELECT count(*)::int AS n FROM licencia
      WHERE api_key_hash = '6500a037b33701a0d8eff7ed75f4ca920b6720f2db073e7b2655b42fdfed49a7'`,
  );
  assert.equal(empresa.rows[0].n, 1);
  assert.equal(licencia.rows[0].n, 1);
});

test('QA-DB-002: restricciones de dominio rechazan datos inválidos', async () => {
  const { empresa, licencia, planta, operador } = await seedBase();
  const sanitizacion = await seedSanitizacion({ licencia, operador, planta });

  const cases = [
    {
      name: 'creditos negativos',
      code: '23514',
      fn: () =>
        pool.query(
          `INSERT INTO licencia (empresa_id, api_key_hash, creditos)
           VALUES ($1, $2, -1)`,
          [empresa.id, 'a'.repeat(64)],
        ),
    },
    {
      name: 'api_key_hash no hex',
      code: '23514',
      fn: () =>
        pool.query(
          `INSERT INTO licencia (empresa_id, api_key_hash) VALUES ($1, $2)`,
          [empresa.id, 'z'.repeat(64)],
        ),
    },
    {
      name: 'api_key_hash duplicada',
      code: '23505',
      fn: () =>
        pool.query(
          `INSERT INTO licencia (empresa_id, api_key_hash) VALUES ($1, $2)`,
          [empresa.id, licencia.api_key_hash ?? 'b'.repeat(64)],
        ),
    },
    {
      name: 'hash_sha256 inválido',
      code: '23514',
      fn: () =>
        pool.query(
          `INSERT INTO certificado (sanitizacion_id, uuid, hash_sha256, payload, origen)
           VALUES ($1, $2, $3, '{}'::jsonb, 'ONLINE')`,
          [sanitizacion.id, crypto.randomUUID(), 'no-es-hash'],
        ),
    },
    {
      name: 'uuid de sanitizacion duplicado',
      code: '23505',
      fn: () =>
        pool.query(
          `INSERT INTO sanitizacion (uuid, licencia_id, operador_id, planta_id, metodo, origen)
           VALUES ($1, $2, $3, $4, 'SATA_ERASE', 'ONLINE')`,
          [sanitizacion.uuid, licencia.id, operador.id, planta.id],
        ),
    },
    {
      name: 'licencia inexistente (FK)',
      code: '23503',
      fn: () =>
        pool.query(
          `INSERT INTO sanitizacion (uuid, licencia_id, operador_id, planta_id, metodo, origen)
           VALUES ($1, 999999, $2, $3, 'NVME_FORMAT', 'ONLINE')`,
          [crypto.randomUUID(), operador.id, planta.id],
        ),
    },
    {
      name: 'operador de otra planta (FK compuesta)',
      code: '23503',
      fn: async () => {
        const otraPlanta = await seedPlanta({ empresaId: empresa.id, nombre: 'PLANTA B' });
        return pool.query(
          `INSERT INTO sanitizacion (uuid, licencia_id, operador_id, planta_id, metodo, origen)
           VALUES ($1, $2, $3, $4, 'NVME_FORMAT', 'ONLINE')`,
          [crypto.randomUUID(), licencia.id, operador.id, otraPlanta.id],
        );
      },
    },
    {
      name: 'segundo hardware_info para la misma sanitizacion (1:1)',
      code: '23505',
      fn: () =>
        pool.query(
          `INSERT INTO hardware_info (sanitizacion_id, tipo_disco) VALUES ($1, 'SATA')`,
          [sanitizacion.id],
        ),
    },
    {
      name: 'fin anterior a inicio',
      code: '23514',
      fn: () =>
        pool.query(
          `INSERT INTO sanitizacion
             (uuid, licencia_id, operador_id, planta_id, metodo, origen, inicio_at, fin_at)
           VALUES ($1, $2, $3, $4, 'NVME_FORMAT', 'ONLINE', now(), now() - interval '1 hour')`,
          [crypto.randomUUID(), licencia.id, operador.id, planta.id],
        ),
    },
    {
      name: 'metodo fuera de catálogo',
      code: '23514',
      fn: () =>
        pool.query(
          `INSERT INTO sanitizacion (uuid, licencia_id, operador_id, planta_id, metodo, origen)
           VALUES ($1, $2, $3, $4, 'FORMATO_MAGICO', 'ONLINE')`,
          [crypto.randomUUID(), licencia.id, operador.id, planta.id],
        ),
    },
  ];

  for (const testCase of cases) {
    await assert.rejects(testCase.fn, (err) => {
      assert.equal(
        err.code,
        testCase.code,
        `${testCase.name}: esperaba ${testCase.code}, llegó ${err.code} (${err.message})`,
      );
      return true;
    }, `falló el caso: ${testCase.name}`);
  }
});

test('QA-DB-011: índices críticos existen (búsqueda por hash, uuid, pendientes)', async () => {
  const result = await pool.query(
    `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`,
  );
  const names = result.rows.map((row) => row.indexname);
  for (const expected of [
    'licencia_api_key_hash_key',
    'sanitizacion_uuid_key',
    'certificado_uuid_key',
    'certificado_hash_sha256_key',
    'idx_certificado_pendiente',
    'idx_sanitizacion_licencia',
    'idx_licencia_empresa',
  ]) {
    assert.ok(names.includes(expected), `falta índice ${expected}`);
  }
});
