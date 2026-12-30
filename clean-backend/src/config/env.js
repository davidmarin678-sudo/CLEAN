/**
 * Lectura y validación fail-fast de la configuración de entorno.
 * SRP: único responsable de interpretar process.env. Ningún otro módulo
 * debe leer process.env directamente (DIP: la config se inyecta).
 */

const REQUIRED = ['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER'];

/**
 * Mapea PGSSLMODE a la opción `ssl` de node-postgres.
 * require      -> cifrado obligatorio sin validar CA (RDS por defecto)
 * verify-full  -> cifrado y validación completa de la CA
 * disable      -> sin TLS
 */
export function sslOptionsFor(mode) {
  switch (mode) {
    case 'require':
      return { rejectUnauthorized: false };
    case 'verify-ca':
    case 'verify-full':
      return { rejectUnauthorized: true };
    case 'disable':
    case undefined:
    case '':
      return undefined;
    default:
      throw new Error(`PGSSLMODE inválido: ${mode} (use require|verify-ca|verify-full|disable)`);
  }
}

export function loadConfig(env = process.env) {
  const missing = REQUIRED.filter((key) => !env[key]);
  if (missing.length > 0) {
    throw new Error(`Configuración incompleta: faltan variables ${missing.join(', ')}`);
  }

  const port = Number(env.PGPORT);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`PGPORT inválido: ${env.PGPORT}`);
  }

  const poolMax = env.DB_POOL_MAX ? Number(env.DB_POOL_MAX) : 10;
  if (!Number.isInteger(poolMax) || poolMax < 1) {
    throw new Error(`DB_POOL_MAX inválido: ${env.DB_POOL_MAX}`);
  }

  const statementTimeout = env.DB_STATEMENT_TIMEOUT_MS ? Number(env.DB_STATEMENT_TIMEOUT_MS) : 5000;
  const connectionTimeout = env.DB_CONNECTION_TIMEOUT_MS ? Number(env.DB_CONNECTION_TIMEOUT_MS) : 5000;

  const sslMode = env.PGSSLMODE || 'disable';

  return {
    host: env.PGHOST,
    port,
    database: env.PGDATABASE,
    user: env.PGUSER,
    password: env.PGPASSWORD || undefined,
    ssl: sslOptionsFor(sslMode),
    sslMode,
    poolMax,
    statementTimeout,
    connectionTimeout,
    apiKeyPepper: env.API_KEY_PEPPER || undefined,
    nodeEnv: env.NODE_ENV || 'development',
  };
}
