/**
 * Contratos (puertos) de la capa de datos.
 *
 * Cada interfaz es pequeña e independiente por consumidor (ISP). Los
 * adaptadores PostgreSQL (`src/repositories/postgres/*`) y cualquier doble
 * de prueba deben cumplir la misma semántica (LSP): mismos parámetros,
 * mismos resultados y mismos modos de error.
 *
 * Los métodos reciben un `client` que puede ser el pool o un cliente de
 * transacción (`withTransaction`), para poder componer operaciones atómicas.
 *
 * @typedef {object} CreditPort
 * @property {(client, licenciaId: number) => Promise<{id:number, creditos:number}|null>} consume
 *   Descuento atómico: UPDATE ... WHERE creditos > 0 RETURNING.
 *   Devuelve null si no hay saldo (nunca deja saldo negativo).
 *
 * @typedef {object} AuthPort
 * @property {(client, apiKeyHash: string) => Promise<object|null>} findByApiKeyHash
 *   Busca licencia por hash SHA-256; nunca recibe la clave en claro.
 *
 * @typedef {object} SanitizationPort
 * @property {(client, data: object) => Promise<object>} insert
 * @property {(client, uuid: string) => Promise<object|null>} findByUuid
 * @property {(client, id: number) => Promise<boolean>} markCreditConsumed
 *   Idempotente: solo marca si credito_consumido_at IS NULL.
 *
 * @typedef {object} HardwarePort
 * @property {(client, data: object) => Promise<object>} insert
 *
 * @typedef {object} CertificatePort
 * @property {(client, data: object) => Promise<{id:number, created:boolean}>} insertIdempotent
 *   Inserta por UNIQUE(uuid); si existe con el mismo hash devuelve created:false;
 *   si existe con hash distinto lanza CertificateConflictError.
 * @property {(client, uuid: string) => Promise<object|null>} findByUuid
 *
 * @typedef {object} TransactionPort
 * @property {(pool, fn: (client) => Promise<any>) => Promise<any>} withTransaction
 */
export {};
