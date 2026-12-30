/**
 * DB-28 — Suite de contrato de los puertos (LSP).
 *
 * Reutilizable: cada contrato es una función que recibe un "harness"
 * (fábrica de implementación + datos semilla). Cualquier adaptador que
 * cumpla el contrato pasa la misma suite; hoy se ejecuta contra el
 * adaptador PostgreSQL real. Si se añade un fake/in-memory, basta con
 * añadir una línea que instancie el mismo contrato.
 *
 * Contratos documentados en src/repositories/contracts/index.js.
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
} from './helpers/db.js';
import * as creditAdapter from '../src/repositories/postgres/creditRepository.js';
import * as authAdapter from '../src/repositories/postgres/authRepository.js';
import * as certificateAdapter from '../src/repositories/postgres/certificateRepository.js';
import { hashApiKey } from '../src/crypto/apiKey.js';
import { hashPayload } from '../src/crypto/certificateHash.js';

let pool;

before(async () => {
  pool = await getPool();
  await resetSchema();
});
beforeEach(truncate);
after(shutdown);

/**
 * Harness: crea el entorno mínimo (licencia con créditos) y devuelve la
 * implementación bajo prueba.
 * @typedef {{ name: string, setup: (opts) => Promise<object>, port: object }} Harness
 */

/* ------------------------- CreditPort contract ------------------------- */

function creditPortContract(/** @type {Harness} */ harness) {
  test(`contrato CreditPort [${harness.name}]: consume descuenta exactamente 1`, async () => {
    const ctx = await harness.setup({ creditos: 5 });
    const updated = await harness.port.consume(ctx.client, ctx.licenciaId);
    assert.ok(updated, 'debe devolver la fila actualizada');
    assert.equal(Number(updated.creditos), 4);
  });

  test(`contrato CreditPort [${harness.name}]: sin saldo devuelve null (no lanza)`, async () => {
    const ctx = await harness.setup({ creditos: 0 });
    const updated = await harness.port.consume(ctx.client, ctx.licenciaId);
    assert.equal(updated, null, 'la semántica acordada es null, no excepción');
  });

  test(`contrato CreditPort [${harness.name}]: licencia inexistente devuelve null`, async () => {
    const ctx = await harness.setup({ creditos: 5 });
    const updated = await harness.port.consume(ctx.client, 999999999);
    assert.equal(updated, null);
  });

  test(`contrato CreditPort [${harness.name}]: getBalance devuelve el saldo actual`, async () => {
    const ctx = await harness.setup({ creditos: 7 });
    const license = await harness.port.getBalance(ctx.client, ctx.licenciaId);
    assert.equal(Number(license.creditos), 7);
    const none = await harness.port.getBalance(ctx.client, 999999999);
    assert.equal(none, null);
  });
}

/* --------------------------- AuthPort contract -------------------------- */

function authPortContract(/** @type {Harness} */ harness) {
  test(`contrato AuthPort [${harness.name}]: findByApiKeyHash encuentra por hash`, async () => {
    const ctx = await harness.setup({ apiKey: 'CONTRATO-KEY-0123456789abcdef012345' });
    const found = await harness.port.findByApiKeyHash(ctx.client, hashApiKey(ctx.apiKey));
    assert.ok(found, 'debe encontrar la licencia por hash');
    assert.equal(Number(found.id), Number(ctx.licenciaId));
    assert.equal(Number(found.empresa_id), Number(ctx.empresaId));
  });

  test(`contrato AuthPort [${harness.name}]: hash desconocido → null`, async () => {
    const ctx = await harness.setup({});
    const found = await harness.port.findByApiKeyHash(ctx.client, 'a'.repeat(64));
    assert.equal(found, null);
  });

  test(`contrato AuthPort [${harness.name}]: nunca devuelve la clave en claro`, async () => {
    const ctx = await harness.setup({ apiKey: 'CONTRATO-KEY-0123456789abcdef012345' });
    const found = await harness.port.findByApiKeyHash(ctx.client, hashApiKey(ctx.apiKey));
    const raw = JSON.stringify(found);
    assert.ok(!raw.includes(ctx.apiKey), 'no debe contener la clave en claro');
    assert.ok(!raw.includes(hashApiKey(ctx.apiKey)), 'tampoco el hash de la clave');
  });
}

/* ------------------------ CertificatePort contract ---------------------- */

function certificatePortContract(/** @type {Harness} */ harness) {
  test(`contrato CertificatePort [${harness.name}]: insertIdempotent crea una vez`, async () => {
    const ctx = await harness.setup({});
    const input = certInput(ctx);
    const first = await harness.port.insertIdempotent(ctx.client, input);
    assert.equal(first.created, true);
    assert.ok(Number(first.id) > 0);

    const second = await harness.port.insertIdempotent(ctx.client, input);
    assert.equal(second.created, false, 'el reintento no debe crear otra fila');
    assert.equal(Number(second.id), Number(first.id), 'debe devolver la misma fila');
  });

  test(`contrato CertificatePort [${harness.name}]: findByUuid → null si no existe`, async () => {
    const ctx = await harness.setup({});
    const found = await harness.port.findByUuid(ctx.client, crypto.randomUUID());
    assert.equal(found, null);
  });

  test(`contrato CertificatePort [${harness.name}]: FK inválida → error de la BD (no inserta)`, async () => {
    const ctx = await harness.setup({});
    await assert.rejects(
      () =>
        harness.port.insertIdempotent(ctx.client, {
          ...certInput(ctx),
          sanitizacionId: 999999999, // sanitización inexistente
        }),
      (err) => {
        assert.equal(err.code, '23503', 'la BD debe rechazar la FK violada');
        return true;
      },
    );
    const count = await ctx.client.query('SELECT count(*)::int AS n FROM certificado');
    assert.equal(count.rows[0].n, 0, 'no debe quedar ninguna fila');
  });
}

/* ----------------------------- orquestación ----------------------------- */

function certInput(ctx) {
  const payload = { version: '2.0', certificado_uuid: crypto.randomUUID() };
  return {
    sanitizacionId: Number(ctx.sanitizacionId),
    uuid: payload.certificado_uuid,
    hashSha256: hashPayload(payload),
    payload,
    origen: 'OFFLINE',
  };
}

// Harness PostgreSQL real: seed + adaptadores nativos.
const pgHarness = {
  name: 'postgres',
  async setup({ creditos = 5, apiKey = 'CONTRATO-DEFAULT-0123456789abcdef01234' } = {}) {
    const empresa = await seedEmpresa();
    const licencia = await seedLicencia({ empresaId: empresa.id, apiKey, creditos });
    // Sanitización mínima para poder insertar certificados (FK).
    const san = await pool.query(
      `INSERT INTO sanitizacion (uuid, licencia_id, operador_id, planta_id, metodo, origen)
       SELECT $1, $2, o.id, p.id, 'NVME_FORMAT', 'OFFLINE'
         FROM operador o JOIN planta p ON p.id = o.planta_id
        LIMIT 1`,
      [crypto.randomUUID(), licencia.id],
    ).catch(() => null);

    let sanitizacionId = san?.rows?.[0]?.id ?? null;
    if (!sanitizacionId) {
      // Sin semilla de planta/operador en este harness: la creamos.
      const p = await pool.query(
        'INSERT INTO planta (empresa_id, nombre) VALUES ($1, $2) RETURNING id',
        [empresa.id, 'PLANTA CONTRATO'],
      );
      const o = await pool.query(
        'INSERT INTO operador (planta_id, nombre) VALUES ($1, $2) RETURNING id',
        [p.rows[0].id, 'OPERADOR CONTRATO'],
      );
      const s = await pool.query(
        `INSERT INTO sanitizacion (uuid, licencia_id, operador_id, planta_id, metodo, origen)
         VALUES ($1, $2, $3, $4, 'NVME_FORMAT', 'OFFLINE') RETURNING id`,
        [crypto.randomUUID(), licencia.id, o.rows[0].id, p.rows[0].id],
      );
      sanitizacionId = s.rows[0].id;
    }

    return { client: pool, licenciaId: licencia.id, empresaId: licencia.empresa_id, apiKey, sanitizacionId };
  },
  port: {
    consume: (client, id) => creditAdapter.consume(client, id),
    getBalance: (client, id) => creditAdapter.getBalance(client, id),
    findByApiKeyHash: (client, hash) => authAdapter.findByApiKeyHash(client, hash),
    insertIdempotent: (client, input) => certificateAdapter.insertIdempotent(client, input),
    findByUuid: (client, uuid) => certificateAdapter.findByUuid(client, uuid),
  },
};

creditPortContract(pgHarness);
authPortContract(pgHarness);
certificatePortContract(pgHarness);

// Punto de extensión (LSP/OCP): añadir otro harness aquí, p. ej.
//   creditPortContract(fakeHarness); authPortContract(fakeHarness); ...
