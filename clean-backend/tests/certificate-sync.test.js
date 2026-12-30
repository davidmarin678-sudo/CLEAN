/**
 * QA-DB-006 … QA-DB-009 / QA-DB-012
 * Sincronización Store & Forward: verificación SHA-256, cobro offline
 * idempotente (D2) y conflictos de UUID.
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
  buildCertificate,
} from './helpers/db.js';
import { createContainer } from '../src/container.js';
import {
  CertificateConflictError,
  CertificateHashError,
  CreditInsufficientError,
} from '../src/errors.js';

let pool;
let container;
let syncService;
let creditService;
let ctx;

before(async () => {
  pool = await getPool();
  await resetSchema();
  container = createContainer();
  syncService = container.services.certificateSyncService;
  creditService = container.services.creditService;
});

beforeEach(async () => {
  await truncate();
  const empresa = await seedEmpresa();
  const licencia = await seedLicencia({ empresaId: empresa.id, creditos: 5 });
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

test('QA-DB-006: sync offline consume 1 crédito y persiste certificado + hardware', async () => {
  const certificate = makeCertificate({ origen: 'OFFLINE' });

  const result = await syncService.sync({
    licenciaId: ctx.licencia.id,
    certificate,
  });

  assert.equal(result.created, true);
  assert.equal(result.creditoConsumido, true);
  assert.equal(await creditService.balance(ctx.licencia.id), 4);

  const cert = await pool.query('SELECT * FROM certificado WHERE uuid = $1', [certificate.uuid]);
  assert.equal(cert.rows.length, 1);

  const san = await pool.query(
    'SELECT credito_consumido_at, origen, estado FROM sanitizacion WHERE uuid = $1',
    [certificate.sanitizacionUuid],
  );
  assert.ok(san.rows[0].credito_consumido_at, 'debe quedar marcado como cobrada');
  assert.equal(san.rows[0].origen, 'OFFLINE');

  const hw = await pool.query(
    'SELECT tipo_disco FROM hardware_info LIMIT 1',
  );
  assert.equal(hw.rows.length, 1, 'debe existir el snapshot de hardware 1:1');
});

test('QA-DB-007: reintento del mismo sync es idempotente (sin doble descuento)', async () => {
  const certificate = makeCertificate({ origen: 'OFFLINE' });

  await syncService.sync({ licenciaId: ctx.licencia.id, certificate });
  const second = await syncService.sync({ licenciaId: ctx.licencia.id, certificate });

  assert.equal(second.created, false);
  assert.equal(second.alreadySynced, true);
  assert.equal(second.creditoConsumido, false);
  assert.equal(await creditService.balance(ctx.licencia.id), 4, 'un solo descuento');

  const count = await pool.query('SELECT count(*)::int AS n FROM certificado');
  assert.equal(count.rows[0].n, 1, 'una sola fila de certificado');
});

test('QA-DB-008: sanitización ya cobrada online no vuelve a descontar', async () => {
  // Simula el flujo online: la API ya descontó al iniciar.
  await creditService.consume(ctx.licencia.id); // 5 → 4
  const certificate = makeCertificate({ origen: 'ONLINE' });

  // La sanitización ya existe (creada al iniciar) con cobro marcado.
  await pool.query(
    `INSERT INTO sanitizacion
       (uuid, licencia_id, operador_id, planta_id, metodo, estado, origen,
        inicio_at, fin_at, credito_consumido_at)
     VALUES ($1, $2, $3, $4, 'NVME_FORMAT', 'EN_PROGRESO', 'ONLINE', now(), NULL, now())`,
    [certificate.sanitizacionUuid, ctx.licencia.id, ctx.operador.id, ctx.planta.id],
  );

  const result = await syncService.sync({ licenciaId: ctx.licencia.id, certificate });

  assert.equal(result.created, true);
  assert.equal(result.creditoConsumido, false, 'no debe cobrar dos veces');
  assert.equal(await creditService.balance(ctx.licencia.id), 4);
});

test('QA-DB-009: mismo UUID con contenido distinto → conflicto, original intacto', async () => {
  const certificate = makeCertificate({ origen: 'OFFLINE' });
  await syncService.sync({ licenciaId: ctx.licencia.id, certificate });

  const tampered = {
    ...certificate,
    payload: { ...certificate.payload, disco: { ...certificate.payload.disco, serial: 'OTRO' } },
    hashSha256: 'f'.repeat(64), // hash que no corresponde al payload original
  };

  // El hash no coincide con el payload → rechazo criptográfico primero.
  await assert.rejects(
    () => syncService.sync({ licenciaId: ctx.licencia.id, certificate: tampered }),
    (err) => {
      assert.ok(err instanceof CertificateHashError);
      return true;
    },
  );

  const original = await pool.query('SELECT hash_sha256 FROM certificado WHERE uuid = $1', [
    certificate.uuid,
  ]);
  assert.equal(original.rows[0].hash_sha256, certificate.hashSha256, 'el original queda intacto');
});

test('QA-DB-009b: mismo UUID, mismo hash, pero payload reconstruido distinto → conflicto', async () => {
  const certificate = makeCertificate({ origen: 'OFFLINE' });
  await syncService.sync({ licenciaId: ctx.licencia.id, certificate });

  // Payload con las mismas claves pero valores alterados y hash recalculado
  // (simula un certificado re-firmado con distinto contenido).
  const rebuilt = buildCertificate({
    licenciaId: ctx.licencia.id,
    operadorId: ctx.operador.id,
    plantaId: ctx.planta.id,
    uuid: certificate.uuid,
    sanitizacionUuid: certificate.sanitizacionUuid,
    payloadOverrides: { disco: { ...certificate.payload.disco, serial: 'MANIPULADO' } },
  });

  await assert.rejects(
    () => syncService.sync({ licenciaId: ctx.licencia.id, certificate: rebuilt }),
    (err) => {
      assert.ok(err instanceof CertificateConflictError);
      assert.equal(err.code, 'CERTIFICATE_CONFLICT');
      return true;
    },
  );
});

test('QA-DB-012: sync offline sin saldo → error y sin escrituras parciales', async () => {
  const licenciaSinSaldo = await seedLicencia({
    empresaId: ctx.empresa.id,
    apiKey: 'SIN-SALDO-0123456789abcdef0123456789',
    creditos: 0,
  });
  const certificate = makeCertificate({ origen: 'OFFLINE' });

  await assert.rejects(
    () => syncService.sync({ licenciaId: licenciaSinSaldo.id, certificate }),
    (err) => {
      assert.ok(err instanceof CreditInsufficientError);
      assert.equal(err.code, 'CREDITO_INSUFICIENTE');
      return true;
    },
  );

  const cert = await pool.query('SELECT count(*)::int AS n FROM certificado');
  const san = await pool.query('SELECT count(*)::int AS n FROM sanitizacion');
  assert.equal(cert.rows[0].n, 0, 'no debe persistirse el certificado');
  assert.equal(san.rows[0].n, 0, 'no debe persistirse la sanitización');
  assert.equal(await creditService.balance(licenciaSinSaldo.id), 0);
});

test('QA-DB: sanitización perteneciente a otra licencia → conflicto', async () => {
  const otraLicencia = await seedLicencia({
    empresaId: ctx.empresa.id,
    apiKey: 'OTRA-KEY-0123456789abcdef0123456789',
    creditos: 5,
  });
  const certificate = makeCertificate({ origen: 'OFFLINE' });

  await syncService.sync({ licenciaId: otraLicencia.id, certificate });

  await assert.rejects(
    () => syncService.sync({ licenciaId: ctx.licencia.id, certificate }),
    (err) => {
      assert.ok(err instanceof CertificateConflictError);
      return true;
    },
  );
});

test('QA-DB: hash inválido o alterado se rechaza antes de tocar la BD', async () => {
  const certificate = makeCertificate({ origen: 'OFFLINE' });

  await assert.rejects(
    () =>
      syncService.sync({
        licenciaId: ctx.licencia.id,
        certificate: { ...certificate, hashSha256: 'abc' },
      }),
    (err) => {
      assert.ok(err instanceof CertificateHashError);
      return true;
    },
  );

  await assert.rejects(
    () =>
      syncService.sync({
        licenciaId: ctx.licencia.id,
        certificate: { ...certificate, payload: { ...certificate.payload, extra: 'x' } },
      }),
    (err) => {
      assert.ok(err instanceof CertificateHashError);
      return true;
    },
  );

  const rows = await pool.query('SELECT count(*)::int AS n FROM certificado');
  assert.equal(rows.rows[0].n, 0);
});
