/**
 * SEC-DB-004 / SEC-DB-005 / SEC-DB-007 (nivel config/crypto) y
 * verificación de secretos del seed.
 * Requiere un usuario con capacidad de crear roles (el de la BD de prueba);
 * si no la tiene, el caso de privilegios se omite con aviso.
 */
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  getPool,
  resetSchema,
  truncate,
  shutdown,
} from './helpers/db.js';
import { loadConfig, sslOptionsFor } from '../src/config/env.js';
import { hashApiKey, API_KEY_REGEX } from '../src/crypto/apiKey.js';
import { hashPayload, canonicalize, verifyPayloadHash } from '../src/crypto/certificateHash.js';
import { CertificateHashError } from '../src/errors.js';
import { createPool, closePool } from '../src/db.js';

let pool;

before(async () => {
  pool = await getPool();
  await resetSchema();
});

beforeEach(truncate);
after(shutdown);

test('SEC-DB-004: PGSSLMODE se traduce correctamente a la opción ssl de pg', () => {
  const base = { PGHOST: 'h', PGPORT: '5432', PGDATABASE: 'd', PGUSER: 'u' };

  const requireCfg = loadConfig({ ...base, PGSSLMODE: 'require' });
  assert.deepEqual(requireCfg.ssl, { rejectUnauthorized: false });

  const fullCfg = loadConfig({ ...base, PGSSLMODE: 'verify-full' });
  assert.deepEqual(fullCfg.ssl, { rejectUnauthorized: true });

  const offCfg = loadConfig({ ...base, PGSSLMODE: 'disable' });
  assert.equal(offCfg.ssl, undefined);

  assert.throws(() => loadConfig({ ...base, PGSSLMODE: 'modo-raro' }), /PGSSLMODE inválido/);
  assert.throws(
    () => loadConfig({ PGHOST: 'h' }),
    /faltan variables/,
    'debe fallar rápido si faltan variables',
  );
  assert.throws(() => loadConfig({ ...base, PGPORT: 'no-numero' }), /PGPORT inválido/);
  assert.equal(typeof sslOptionsFor, 'function');
});

test('SEC-DB-007: canonicalización y verificación SHA-256 del certificado', () => {
  const a = { b: 2, a: 1, nested: { z: 1, y: [3, 2, 1] } };
  const b = { nested: { y: [3, 2, 1], z: 1 }, a: 1, b: 2 }; // mismo objeto, otro orden

  assert.equal(canonicalize(a), canonicalize(b), 'el orden de claves no debe cambiar el hash');
  assert.equal(hashPayload(a), hashPayload(b));

  const hash = hashPayload(a);
  assert.doesNotThrow(() => verifyPayloadHash(a, hash));

  // Alterar un valor invalida la verificación.
  const altered = { ...a, b: 3 };
  assert.throws(() => verifyPayloadHash(altered, hash), CertificateHashError);

  // Formato de hash inválido.
  assert.throws(() => verifyPayloadHash(a, 'ABC'), CertificateHashError);
  assert.throws(() => verifyPayloadHash(a, 'g'.repeat(64)), CertificateHashError);
});

test('SEC-DB-003: el seed solo contiene hashes, nunca claves en claro', async () => {
  await resetSchema(); // el seed vive en el bootstrap; lo recreamos tras el truncate

  const devKey = 'CLEAN-DEV-KEY-0123456789abcdef012345';
  const devHash = '6500a037b33701a0d8eff7ed75f4ca920b6720f2db073e7b2655b42fdfed49a7';

  assert.equal(hashApiKey(devKey), devHash, 'el hash del seed debe coincidir con la clave de prueba');
  assert.match(devHash, /^[0-9a-f]{64}$/);
  assert.ok(API_KEY_REGEX.test(devKey), 'la clave de prueba debe cumplir el regex del PDF');

  const rows = await pool.query(
    `SELECT api_key_hash FROM licencia WHERE api_key_hash = $1`,
    [devHash],
  );
  assert.equal(rows.rows.length, 1, 'el seed debe registrar la licencia de prueba por hash');
});

test('SEC-DB-005: el rol de aplicación no puede ejecutar DDL (privilegios mínimos)', async (t) => {
  const roleName = 'clean_app_nologin_test';
  const dbName = pool.options?.database ?? process.env.PGDATABASE ?? 'clean_test';

  // Crear el rol requiere superusuario; si no es posible, se omite el caso.
  try {
    await pool.query(`REVOKE ALL ON SCHEMA public FROM ${roleName}`).catch(() => {});
    await pool.query(`DROP ROLE IF EXISTS ${roleName}`);
    await pool.query(`CREATE ROLE ${roleName} LOGIN PASSWORD 'prueba-secreta-123'`);
  } catch (err) {
    t.diagnostic(`SEC-DB-005 omitido: sin permisos para crear roles (${err.code})`);
    return;
  }

  try {
    await pool.query(
      `GRANT USAGE ON SCHEMA public TO ${roleName};
       GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO ${roleName};
       GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${roleName};`,
    );

    const appPool = createPool({
      host: process.env.PGHOST,
      port: Number(process.env.PGPORT),
      database: dbName,
      user: roleName,
      password: 'prueba-secreta-123',
      ssl: undefined,
      poolMax: 2,
      connectionTimeoutMillis: 5000,
      statementTimeout: 5000,
    });

    try {
      // Lectura y escritura DML: permitidas.
      const readable = await appPool.query('SELECT count(*)::int AS n FROM licencia');
      assert.equal(typeof readable.rows[0].n, 'number');

      // DDL: debe fallar con 42501 (permission denied).
      await assert.rejects(
        () => appPool.query('CREATE TABLE hack (id int)'),
        (err) => {
          assert.equal(err.code, '42501');
          return true;
        },
        'el rol de aplicación NO puede crear tablas',
      );
      await assert.rejects(
        () => appPool.query('DROP TABLE licencia'),
        (err) => {
          assert.equal(err.code, '42501');
          return true;
        },
        'el rol de aplicación NO puede borrar tablas',
      );
      await assert.rejects(
        () => appPool.query('ALTER TABLE licencia ADD COLUMN pwned int'),
        (err) => {
          assert.equal(err.code, '42501');
          return true;
        },
      );
    } finally {
      await closePool(appPool);
    }
  } finally {
    // Revocar todo antes de dropear el rol (los privilegios son dependencias).
    await pool
      .query(
        `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${roleName};
         REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${roleName};
         REVOKE ALL ON SCHEMA public FROM ${roleName};`,
      )
      .catch(() => {});
    await pool.query(`DROP ROLE IF EXISTS ${roleName}`).catch(() => {});
  }
});
