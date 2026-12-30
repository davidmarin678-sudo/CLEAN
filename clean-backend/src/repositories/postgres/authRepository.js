/**
 * Adaptador PostgreSQL de AuthPort (D3: lookup por hash, jamás por clave clara).
 */

export async function findByApiKeyHash(client, apiKeyHash) {
  const result = await client.query(
    `SELECT id, empresa_id, creditos, estado, expira_at, created_at
       FROM licencia
      WHERE api_key_hash = $1`,
    [apiKeyHash],
  );
  return result.rows[0] ?? null;
}
