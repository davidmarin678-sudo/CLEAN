/**
 * Composition root: única lugar que une adaptadores PostgreSQL con servicios
 * (DIP). `server.js` y los tests consumen este contenedor; ningún servicio
 * importa `pg` ni `db.js` directamente.
 */
import { loadConfig } from './config/env.js';
import { createPool, withTransaction } from './db.js';
import * as creditRepository from './repositories/postgres/creditRepository.js';
import * as authRepository from './repositories/postgres/authRepository.js';
import * as sanitizationRepository from './repositories/postgres/sanitizationRepository.js';
import * as hardwareRepository from './repositories/postgres/hardwareRepository.js';
import * as certificateRepository from './repositories/postgres/certificateRepository.js';
import { AuthService } from './services/authService.js';
import { CreditService } from './services/creditService.js';
import { CertificateSyncService } from './services/certificateSyncService.js';

export function createContainer(config = loadConfig()) {
  const pool = createPool(config);

  const authService = new AuthService({
    pool,
    authRepository,
    pepper: config.apiKeyPepper,
  });
  const creditService = new CreditService({ pool, creditRepository });
  const certificateSyncService = new CertificateSyncService({
    pool,
    withTransaction,
    sanitizationRepository,
    hardwareRepository,
    certificateRepository,
    creditRepository,
  });

  return {
    config,
    pool,
    repositories: {
      creditRepository,
      authRepository,
      sanitizationRepository,
      hardwareRepository,
      certificateRepository,
    },
    services: { authService, creditService, certificateSyncService },
    withTransaction: (fn) => withTransaction(pool, fn),
    /** Cierre ordenado ante SIGTERM/SIGINT (DB-25): sin conexiones colgadas. */
    closeOnSignals() {
      const handler = () => {
        this.close()
          .then(() => process.exit(0))
          .catch(() => process.exit(1));
      };
      process.once('SIGTERM', handler);
      process.once('SIGINT', handler);
      return () => {
        process.off('SIGTERM', handler);
        process.off('SIGINT', handler);
      };
    },
    async close() {
      await pool.end();
    },
  };
}
