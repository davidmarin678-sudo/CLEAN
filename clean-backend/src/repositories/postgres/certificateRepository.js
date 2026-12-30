/**
 * Adaptador PostgreSQL de CertificatePort.
 * Idempotencia respaldada por restricciones UNIQUE de la BD (R7).
 */
import { CertificateConflictError } from '../../errors.js';

export async function findByUuid(client, uuid) {
  const result = await client.query(
    `SELECT id, sanitizacion_id, uuid, hash_sha256, payload, origen, sincronizado_at
       FROM certificado
      WHERE uuid = $1`,
    [uuid],
  );
  return result.rows[0] ?? null;
}

/**
 * Inserta un certificado de forma idempotente por UUID.
 * - Si no existe: lo inserta y devuelve { created: true }.
 * - Si existe con el MISMO hash: devuelve { created: false } (reintento seguro).
 * - Si existe con hash DISTINTo: lanza CertificateConflictError (no sobrescribe).
 */
export async function insertIdempotent(client, data) {
  const inserted = await client.query(
    `INSERT INTO certificado
       (sanitizacion_id, uuid, hash_sha256, payload, origen, sincronizado_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, now())
     ON CONFLICT (uuid) DO NOTHING
     RETURNING id, uuid, hash_sha256`,
    [data.sanitizacionId, data.uuid, data.hashSha256, JSON.stringify(data.payload), data.origen],
  );

  if (inserted.rows[0]) {
    return { id: Number(inserted.rows[0].id), created: true };
  }

  // El UUID ya existía: validar que sea el mismo contenido antes de reintentar.
  const existing = await findByUuid(client, data.uuid);
  if (!existing) {
    // Carrera extrema: la fila existió y desapareció; se deja reintentar.
    throw new CertificateConflictError('No se pudo verificar el certificado existente');
  }
  if (existing.hash_sha256 !== data.hashSha256) {
    throw new CertificateConflictError();
  }
  return { id: Number(existing.id), created: false };
}
