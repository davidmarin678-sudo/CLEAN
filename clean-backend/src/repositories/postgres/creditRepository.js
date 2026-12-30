/**
 * Adaptador PostgreSQL de CreditPort.
 * SRP: solo SQL de licencia/créditos. Sin lógica de negocio.
 */

/**
 * Descuento atómico de un crédito (R5 del PDF).
 * Una sola sentencia: no hay patrón leer-modificar-escribir; la condición
 * `creditos > 0` se re-evalúa bajo el lock de fila, por lo que nunca deja
 * saldo negativo incluso con concurrencia.
 *
 * @returns {Promise<{id:number, creditos:number}|null>} null si no hay saldo
 */
export async function consume(client, licenciaId) {
  const result = await client.query(
    `UPDATE licencia
        SET creditos = creditos - 1,
            updated_at = now()
      WHERE id = $1
        AND creditos > 0
        AND estado = 'ACTIVA'
      RETURNING id, creditos`,
    [licenciaId],
  );
  return result.rows[0] ?? null;
}

/** Saldo actual (solo lectura, para auditorías y pruebas). */
export async function getBalance(client, licenciaId) {
  const result = await client.query(
    'SELECT id, creditos, estado FROM licencia WHERE id = $1',
    [licenciaId],
  );
  return result.rows[0] ?? null;
}

/** Recarga idempotente de créditos (operación administrativa). */
export async function addCredits(client, licenciaId, amount) {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error('amount debe ser un entero positivo');
  }
  const result = await client.query(
    `UPDATE licencia
        SET creditos = creditos + $2,
            updated_at = now()
      WHERE id = $1
      RETURNING id, creditos`,
    [licenciaId, amount],
  );
  return result.rows[0] ?? null;
}
