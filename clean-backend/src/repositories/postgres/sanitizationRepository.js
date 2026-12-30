/**
 * Adaptador PostgreSQL de SanitizationPort.
 */
import { CertificateConflictError } from '../../errors.js';

export async function insert(client, data) {
  const result = await client.query(
    `INSERT INTO sanitizacion
       (uuid, licencia_id, operador_id, planta_id, metodo, estado, origen,
        inicio_at, fin_at, credito_consumido_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, uuid, licencia_id, estado, origen, credito_consumido_at`,
    [
      data.uuid,
      data.licenciaId,
      data.operadorId,
      data.plantaId,
      data.metodo,
      data.estado ?? 'PENDIENTE',
      data.origen,
      data.inicioAt ?? null,
      data.finAt ?? null,
      data.creditoConsumidoAt ?? null,
    ],
  );
  return result.rows[0];
}

export async function findByUuid(client, uuid) {
  const result = await client.query(
    `SELECT id, uuid, licencia_id, operador_id, planta_id, metodo, estado, origen,
            inicio_at, fin_at, credito_consumido_at
       FROM sanitizacion
      WHERE uuid = $1`,
    [uuid],
  );
  return result.rows[0] ?? null;
}

/**
 * Marca el cobro de forma idempotente: solo transiciona si aún no estaba
 * marcado (D2). Devuelve true si esta llamada fue la que marcó.
 */
export async function markCreditConsumed(client, id) {
  const result = await client.query(
    `UPDATE sanitizacion
        SET credito_consumido_at = COALESCE(credito_consumido_at, now())
      WHERE id = $1
      RETURNING credito_consumido_at`,
    [id],
  );
  return result.rows[0] !== undefined;
}

export async function markCompleted(client, id, { inicioAt, finAt } = {}) {
  const result = await client.query(
    `UPDATE sanitizacion
        SET estado = 'COMPLETADA',
            inicio_at = COALESCE($2, inicio_at),
            fin_at = COALESCE($3, fin_at)
      WHERE id = $1
      RETURNING id, estado, inicio_at, fin_at`,
    [id, inicioAt ?? null, finAt ?? null],
  );
  if (!result.rows[0]) {
    throw new CertificateConflictError('Sanitización no encontrada al marcar completada');
  }
  return result.rows[0];
}
