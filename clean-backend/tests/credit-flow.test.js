/**
 * QA-DB-003 / QA-DB-004 / QA-DB-005 + propiedad "saldo nunca negativo".
 * Flujo de créditos: descuento atómico, concurrencia y rollback.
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
import { createContainer } from '../src/container.js';
import { withTransaction } from '../src/db.js';
import { CreditInsufficientError } from '../src/errors.js';

let pool;
let container;
let creditService;

before(async () => {
  pool = await getPool();
  await resetSchema();
  container = createContainer();
  creditService = container.services.creditService;
});

beforeEach(truncate);
after(async () => {
  await container.close();
  await shutdown();
});

async function licenseWithCredits(creditos) {
  const empresa = await seedEmpresa();
  return seedLicencia({ empresaId: empresa.id, creditos });
}

test('QA-DB-003: consumo atómico 3 → 2 y rechazo controlado con saldo 0', async () => {
  const licencia = await licenseWithCredits(3);

  const restante = await creditService.consume(licencia.id);
  assert.equal(restante, 2);

  await creditService.consume(licencia.id);
  assert.equal(await creditService.balance(licencia.id), 1);
  await creditService.consume(licencia.id);

  await assert.rejects(
    () => creditService.consume(licencia.id),
    (err) => {
      assert.ok(err instanceof CreditInsufficientError);
      assert.equal(err.code, 'CREDITO_INSUFICIENTE');
      return true;
    },
  );
  assert.equal(await creditService.balance(licencia.id), 0, 'el saldo no puede bajar de 0');
});

test('QA-DB-004: 20 consumos simultáneos con 1 crédito → exactamente 1 éxito', async () => {
  const licencia = await licenseWithCredits(1);

  const results = await Promise.allSettled(
    Array.from({ length: 20 }, () => creditService.consume(licencia.id)),
  );

  const ok = results.filter((r) => r.status === 'fulfilled');
  const failed = results.filter((r) => r.status === 'rejected');

  assert.equal(ok.length, 1, 'solo una petición puede cobrar el único crédito');
  assert.equal(failed.length, 19);
  for (const failure of failed) {
    assert.ok(failure.reason instanceof CreditInsufficientError);
  }
  assert.equal(await creditService.balance(licencia.id), 0);
});

test('QA-DB-005: si falla el registro posterior, el descuento se revierte (rollback)', async () => {
  const licencia = await licenseWithCredits(5);
  const empresa = await seedEmpresa('EMPRESA ROLLBACK');
  const planta = await seedPlanta({ empresaId: empresa.id });
  const operador = await seedOperador({ plantaId: planta.id });

  await assert.rejects(
    () =>
      withTransaction(pool, async (client) => {
        await creditService.consumeInTransaction(client, licencia.id);
        // Fallo forzado a mitad de transacción (uuid inválido → violación de tipo)
        await client.query(
          `INSERT INTO sanitizacion (uuid, licencia_id, operador_id, planta_id, metodo, origen)
           VALUES ('no-es-uuid', $1, $2, $3, 'NVME_FORMAT', 'ONLINE')`,
          [licencia.id, operador.id, planta.id],
        );
      }),
    (err) => {
      assert.ok(err instanceof Error);
      return true;
    },
  );

  assert.equal(await creditService.balance(licencia.id), 5, 'el descuento debe revertirse');
  const rows = await pool.query('SELECT count(*)::int AS n FROM sanitizacion');
  assert.equal(rows.rows[0].n, 0, 'no debe quedar ninguna fila parcial');
});

test('propiedad: tras cualquier secuencia de consumos el saldo nunca es negativo', async () => {
  const licencia = await licenseWithCredits(5);
  let esperado = 5;

  for (let i = 0; i < 30; i += 1) {
    try {
      await creditService.consume(licencia.id);
      esperado -= 1;
    } catch (err) {
      assert.ok(err instanceof CreditInsufficientError, `error inesperado: ${err.message}`);
    }
    const saldo = await creditService.balance(licencia.id);
    assert.ok(saldo >= 0, `saldo negativo detectado: ${saldo}`);
    assert.equal(saldo, esperado, 'el saldo observado debe coincidir con el modelo');
  }
});
