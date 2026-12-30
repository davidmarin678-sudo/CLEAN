/**
 * Caso de uso: autenticación por API Key (D3).
 * SRP: valida el formato, calcula el hash y consulta por hash.
 * DIP: recibe AuthPort inyectado; no conoce PostgreSQL.
 */
import { assertValidApiKey, hashApiKey } from '../crypto/apiKey.js';
import {
  InvalidApiKeyError,
  LicenseInactiveError,
  LicenseNotFoundError,
} from '../errors.js';

export class AuthService {
  /** @param {{ pool: object, authRepository: { findByApiKeyHash: Function }, pepper?: string }} deps */
  constructor({ pool, authRepository, pepper } = {}) {
    this.pool = pool;
    this.authRepository = authRepository;
    this.pepper = pepper;
  }

  /**
   * Autentica una API Key y devuelve la licencia vigente.
   * Lanza InvalidApiKeyError (formato), LicenseNotFoundError (desconocida)
   * o LicenseInactiveError (suspendida/expirada).
   */
  async authenticate(apiKey, client = null) {
    assertValidApiKey(apiKey); // regex estricta del PDF antes de tocar la BD
    const apiKeyHash = hashApiKey(apiKey, this.pepper);
    const license = await this.authRepository.findByApiKeyHash(client ?? this.pool, apiKeyHash);
    if (!license) {
      throw new LicenseNotFoundError();
    }
    if (license.estado !== 'ACTIVA') {
      throw new LicenseInactiveError();
    }
    if (license.expira_at && new Date(license.expira_at) < new Date()) {
      throw new LicenseInactiveError('Licencia expirada');
    }
    return {
      licenciaId: Number(license.id),
      empresaId: Number(license.empresa_id),
      creditos: Number(license.creditos),
      expiraAt: license.expira_at,
    };
  }
}
