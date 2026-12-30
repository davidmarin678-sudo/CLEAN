/**
 * E2E-DB-001 … E2E-DB-010 + SEC-DB-006 (fuga de errores)
 * Pruebas de red contra la API real (Express) con PostgreSQL real detrás.
 */
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {
  getPool,
  resetSchema,
  truncate,
  shutdown,
  seedEmpresa,
  seedLicencia,
  seedPlanta,
  seedOperador,
  buildCertificate,
} from './helpers/db.js';
import { createContainer } from '../src/container.js';
import { createApp } from '../src/server.js';

let pool;
let container;
let app;
let ctx;

const API_KEY = 'E2E-KEY-0123456789abcdef0123456789';

before(async () => {
  pool = await getPool();
  await resetSchema();
  container = createContainer();
  app = createApp(container);
});

beforeEach(async () => {
  await truncate();
  const empresa = await seedEmpresa();
  const licencia = await seedLicencia({ empresaId: empresa.id, apiKey: API_KEY, creditos: 10 });
  const planta = await seedPlanta({ empresaId: empresa.id });
  const operador = await seedOperador({ plantaId: planta.id });
  ctx = { empresa, licencia, planta, operador };
});

after(async () => {
  await container.close();
  await shutdown();
});

function makeCertificate(overrides = {}) {
  return buildCertificate({
    licenciaId: ctx.licencia.id,
    operadorId: ctx.operador.id,
    plantaId: ctx.planta.id,
    ...overrides,
  });
}

test('health: el pool de PostgreSQL responde', async () => {
  const res = await request(app).get('/health').expect(200);
  assert.equal(res.body.status, 'ok');
});

test('E2E-DB-001: /auth con API Key válida devuelve sesión sin exponer la clave', async () => {
  const res = await request(app)
    .post('/auth')
    .send({ apiKey: API_KEY })
    .expect(200);

  assert.equal(res.body.licenciaId, Number(ctx.licencia.id));
  assert.equal(res.body.creditos, 10);
  const raw = JSON.stringify(res.body);
  assert.ok(!raw.includes(API_KEY), 'no debe devolver la clave en claro');
  assert.ok(!/api_key/i.test(raw), 'no debe devolver campos de clave');
});

test('E2E-DB-002: formato inválido o inyección → 401 sin filtrar SQL', async () => {
  const badKeys = [
    'x'.repeat(31),
    'x'.repeat(65),
    "'; DROP TABLE licencia; --",
    "' OR '1'='1",
  ];
  for (const apiKey of badKeys) {
    const res = await request(app).post('/auth').send({ apiKey }).expect(401);
    assert.equal(res.body.error.code, 'INVALID_API_KEY');
    const raw = JSON.stringify(res.body);
    assert.ok(!/SELECT|INSERT|DROP|syntax|at .*\.js/.test(raw), 'no debe filtrar SQL ni stack');
  }

  const tables = await pool.query(
    `SELECT count(*)::int AS n FROM information_schema.tables
      WHERE table_schema = 'public'`,
  );
  assert.equal(tables.rows[0].n, 7, 'las 7 tablas deben seguir intactas');
});

test('E2E-DB-003/004: /credits/consume descuenta y rechaza con saldo 0', async () => {
  const first = await request(app)
    .post('/credits/consume')
    .send({ apiKey: API_KEY })
    .expect(200);
  assert.equal(first.body.creditosRestantes, 9);

  for (let i = 0; i < 9; i += 1) {
    await request(app).post('/credits/consume').send({ apiKey: API_KEY }).expect(200);
  }

  const empty = await request(app)
    .post('/credits/consume')
    .send({ apiKey: API_KEY })
    .expect(402);
  assert.equal(empty.body.error.code, 'CREDITO_INSUFICIENTE');

  const saldo = await pool.query('SELECT creditos FROM licencia WHERE id = $1', [
    ctx.licencia.id,
  ]);
  assert.equal(saldo.rows[0].creditos, 0, 'nunca debe quedar negativo');
});

test('E2E-DB-006/007: sync offline cobra una vez y el reintento es idempotente', async () => {
  const certificate = makeCertificate({ origen: 'OFFLINE' });

  const first = await request(app)
    .post('/certificates/sync')
    .send({ apiKey: API_KEY, certificate })
    .expect(201);
  assert.equal(first.body.created, true);
  assert.equal(first.body.creditoConsumido, true);

  const second = await request(app)
    .post('/certificates/sync')
    .send({ apiKey: API_KEY, certificate })
    .expect(200);
  assert.equal(second.body.created, false);
  assert.equal(second.body.alreadySynced, true);
  assert.equal(second.body.creditoConsumido, false);

  const saldo = await pool.query('SELECT creditos FROM licencia WHERE id = $1', [
    ctx.licencia.id,
  ]);
  assert.equal(saldo.rows[0].creditos, 9, 'exactamente un descuento');

  const certs = await pool.query('SELECT count(*)::int AS n FROM certificado');
  assert.equal(certs.rows[0].n, 1, 'una sola fila de certificado');
});

test('E2E-DB-008: sync offline sin saldo → 402 y nada persistido', async () => {
  const sinSaldo = await seedLicencia({
    empresaId: ctx.empresa.id,
    apiKey: 'E2E-SIN-SALDO-0123456789abcdef012345',
    creditos: 0,
  });
  const certificate = makeCertificate({ origen: 'OFFLINE' });

  const res = await request(app)
    .post('/certificates/sync')
    .send({ apiKey: sinSaldo.apiKey, certificate })
    .expect(402);
  assert.equal(res.body.error.code, 'CREDITO_INSUFICIENTE');

  const certs = await pool.query('SELECT count(*)::int AS n FROM certificado');
  const sans = await pool.query('SELECT count(*)::int AS n FROM sanitizacion');
  assert.equal(certs.rows[0].n, 0);
  assert.equal(sans.rows[0].n, 0, 'sin escrituras parciales');
});

test('E2E-DB-009: payload o hash alterado → 400 y nada persistido', async () => {
  const certificate = makeCertificate({ origen: 'OFFLINE' });

  const tampered = await request(app)
    .post('/certificates/sync')
    .send({
      apiKey: API_KEY,
      certificate: { ...certificate, payload: { ...certificate.payload, extra: 'x' } },
    })
    .expect(400);
  assert.equal(tampered.body.error.code, 'CERTIFICATE_HASH_INVALID');

  const malformed = await request(app)
    .post('/certificates/sync')
    .send({ apiKey: API_KEY, certificate: { uuid: 'x' } })
    .expect(400);
  assert.equal(malformed.body.error.code, 'INVALID_CERTIFICATE');

  const broken = await request(app)
    .post('/certificates/sync')
    .set('Content-Type', 'application/json')
    .send('{"apiKey": ')
    .expect(400);
  assert.equal(broken.body.error.code, 'INVALID_JSON');
  assert.ok(!/at .*\.js/.test(JSON.stringify(broken.body)), 'sin stack traces');

  const certs = await pool.query('SELECT count(*)::int AS n FROM certificado');
  assert.equal(certs.rows[0].n, 0);
});

test('E2E-DB-010: otra licencia no puede conciliar una sanitización ajena (aislamiento)', async () => {
  // La licencia A crea la sanitización vía sync.
  const certificateA = makeCertificate({ origen: 'OFFLINE' });
  await request(app)
    .post('/certificates/sync')
    .send({ apiKey: API_KEY, certificate: certificateA })
    .expect(201);

  // Una licencia B intenta conciliar la MISMA sanitización con otro certificado.
  const licenciaB = await seedLicencia({
    empresaId: ctx.empresa.id,
    apiKey: 'E2E-EMPRESA-B-0123456789abcdef012345',
    creditos: 10,
  });
  const certificateB = makeCertificate({
    origen: 'OFFLINE',
    sanitizacionUuid: certificateA.sanitizacionUuid,
  });

  const res = await request(app)
    .post('/certificates/sync')
    .send({ apiKey: licenciaB.apiKey, certificate: certificateB })
    .expect(409);
  assert.equal(res.body.error.code, 'CERTIFICATE_CONFLICT');

  // Los créditos de B quedan intactos (rollback total).
  const saldoB = await pool.query('SELECT creditos FROM licencia WHERE id = $1', [
    licenciaB.id,
  ]);
  assert.equal(saldoB.rows[0].creditos, 10);
});

test('E2E-DB: consumos concurrentes por HTTP con 1 crédito → exactamente 1 éxito', async () => {
  const unaSola = await seedLicencia({
    empresaId: ctx.empresa.id,
    apiKey: 'E2E-UNA-SOLA-0123456789abcdef012345',
    creditos: 1,
  });

  const responses = await Promise.all(
    Array.from({ length: 10 }, () =>
      request(app).post('/credits/consume').send({ apiKey: unaSola.apiKey }),
    ),
  );

  const ok = responses.filter((r) => r.status === 200);
  const rejected = responses.filter((r) => r.status === 402);
  assert.equal(ok.length, 1, 'solo una petición puede cobrar');
  assert.equal(rejected.length, 9);

  const saldo = await pool.query('SELECT creditos FROM licencia WHERE id = $1', [unaSola.id]);
  assert.equal(saldo.rows[0].creditos, 0);
});
