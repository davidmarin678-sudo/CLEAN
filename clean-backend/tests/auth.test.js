/**
 * E2E-DB-001 / E2E-DB-002 / SEC-DB-001 (nivel servicio)
 * Autenticación por API Key hasheada (D3) y validación estricta de formato.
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
  hashApiKey,
} from './helpers/db.js';
import { createContainer } from '../src/container.js';
import {
  InvalidApiKeyError,
  LicenseInactiveError,
  LicenseNotFoundError,
} from '../src/errors.js';

let pool;
let container;
let authService;

before(async () => {
  pool = await getPool();
  await resetSchema();
  container = createContainer();
  authService = container.services.authService;
});

beforeEach(truncate);
after(async () => {
  await container.close();
  await shutdown();
});

test('E2E-DB-001: API Key válida autentica y la licencia activa devuelve saldo', async () => {
  const empresa = await seedEmpresa();
  const apiKey = 'VALIDA-0123456789abcdef0123456789';
  const licencia = await seedLicencia({ empresaId: empresa.id, apiKey, creditos: 7 });

  const session = await authService.authenticate(apiKey);

  assert.equal(session.licenciaId, Number(licencia.id));
  assert.equal(session.empresaId, Number(empresa.id));
  assert.equal(session.creditos, 7);

  // D3: la clave en claro NUNCA debe estar almacenada.
  const stored = await pool.query(
    'SELECT api_key_hash FROM licencia WHERE id = $1',
    [licencia.id],
  );
  assert.equal(stored.rows[0].api_key_hash, hashApiKey(apiKey));
  assert.notEqual(stored.rows[0].api_key_hash, apiKey);
});

test('E2E-DB-002: formato inválido (31/65 chars o caracteres prohibidos) se rechaza sin consultar BD', async () => {
  const empresa = await seedEmpresa();
  await seedLicencia({ empresaId: empresa.id });

  const invalidKeys = [
    'x'.repeat(31),                               // 31 chars (límite inferior)
    'x'.repeat(65),                               // 65 chars (límite superior)
    'con espacios 0123456789abcdef0123456789',   // espacio prohibido
    'clave-con-ñ-0123456789abcdef01234567890',   // ñ fuera de [A-Za-z0-9_-]
    'clave;DROP TABLE licencia;--0123456789ab',   // inyección
    1234567890,                                   // no string
    null,
  ];

  for (const key of invalidKeys) {
    await assert.rejects(
      () => authService.authenticate(key),
      (err) => {
        assert.ok(err instanceof InvalidApiKeyError, `esperaba InvalidApiKeyError: ${err.message}`);
        return true;
      },
      `debió rechazar: ${String(key).slice(0, 40)}`,
    );
  }
});

test('SEC-DB-001: payloads de inyección SQL como API Key no alteran la BD', async () => {
  const empresa = await seedEmpresa();
  await seedLicencia({ empresaId: empresa.id });

  const before = await pool.query('SELECT count(*)::int AS n FROM licencia');

  const payloads = [
    "'; DROP TABLE licencia; --",
    "' OR '1'='1",
    'admin--',
    '"; DELETE FROM empresa WHERE 1=1; --',
  ];
  for (const payload of payloads) {
    await assert.rejects(() => authService.authenticate(payload), InvalidApiKeyError);
  }

  const after = await pool.query('SELECT count(*)::int AS n FROM licencia');
  assert.equal(after.rows[0].n, before.rows[0].n, 'ninguna fila debe verse afectada');

  const tables = await pool.query(
    `SELECT count(*)::int AS n FROM information_schema.tables
      WHERE table_schema = 'public'`,
  );
  assert.equal(tables.rows[0].n, 7, 'las 7 tablas deben seguir intactas');
});

test('E2E-DB: clave con formato válido pero desconocida → LicenseNotFoundError', async () => {
  const empresa = await seedEmpresa();
  await seedLicencia({ empresaId: empresa.id });

  await assert.rejects(
    () => authService.authenticate('DESCONOCIDA-0123456789abcdef0123456789'),
    (err) => {
      assert.ok(err instanceof LicenseNotFoundError);
      assert.equal(err.status, 401);
      return true;
    },
  );
});

test('E2E-DB: licencia suspendida o expirada → LicenseInactiveError', async () => {
  const empresa = await seedEmpresa();

  const suspendida = await seedLicencia({
    empresaId: empresa.id,
    apiKey: 'SUSPENDIDA-0123456789abcdef0123456789',
    estado: 'SUSPENDIDA',
  });
  await assert.rejects(
    () => authService.authenticate(suspendida.apiKey),
    LicenseInactiveError,
  );

  const expirada = await seedLicencia({
    empresaId: empresa.id,
    apiKey: 'EXPIRADA-0123456789abcdef01234567890',
    expiraAt: '2020-01-01T00:00:00Z',
  });
  await assert.rejects(
    () => authService.authenticate(expirada.apiKey),
    (err) => {
      assert.ok(err instanceof LicenseInactiveError);
      return true;
    },
  );
});
