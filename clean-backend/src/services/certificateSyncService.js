/**
 * Caso de uso: sincronización Store & Forward de certificados (R6, R7, D2).
 *
 * Flujo (una sola transacción ACID):
 *  1. Verifica SHA-256 canónico del payload.
 *  2. Si el certificado ya existe con el mismo hash → reintento idempotente,
 *     sin consumir créditos ni crear filas.
 *  3. Si no existe la sanitización (origen offline) → la crea con el snapshot
 *     de hardware.
 *  4. Solo si `credito_consumido_at IS NULL` → descuenta un crédito atómico
 *     y lo marca. Si no hay saldo → CreditInsufficientError (rollback total).
 *  5. Inserta el certificado idempotente por UUID.
 *
 * DIP: recibe puertos inyectados; no importa `pg` ni `db.js`.
 */
import { verifyPayloadHash } from '../crypto/certificateHash.js';
import {
  CertificateConflictError,
  CreditInsufficientError,
  InvalidCertificateError,
} from '../errors.js';

export class CertificateSyncService {
  /** @param {{ pool, withTransaction, sanitizationRepository, hardwareRepository,
   *           certificateRepository, creditRepository }} deps */
  constructor({
    pool,
    withTransaction,
    sanitizationRepository,
    hardwareRepository,
    certificateRepository,
    creditRepository,
  }) {
    this.pool = pool;
    this.withTransaction = withTransaction;
    this.sanitizationRepository = sanitizationRepository;
    this.hardwareRepository = hardwareRepository;
    this.certificateRepository = certificateRepository;
    this.creditRepository = creditRepository;
  }

  /**
   * @param {object} input
   * @param {string} input.licenciaId  licencia autenticada que presenta el certificado
   * @param {object} input.certificate
   *   { uuid, sanitizacionUuid, metodo, origen, inicioAt, finAt, hardware, payload, hashSha256 }
   * @returns {Promise<{created:boolean, certificadoId:number, creditoConsumido:boolean}>}
   */
  async sync({ licenciaId, certificate }) {
    if (
      !certificate ||
      typeof certificate !== 'object' ||
      typeof certificate.payload !== 'object' ||
      certificate.payload === null ||
      typeof certificate.uuid !== 'string' ||
      typeof certificate.sanitizacionUuid !== 'string' ||
      typeof certificate.hashSha256 !== 'string'
    ) {
      throw new InvalidCertificateError();
    }
    const { payload, hashSha256 } = certificate;

    // Verificación criptográfica ANTES de tocar la BD (falla rápido, sin escrituras).
    verifyPayloadHash(payload, hashSha256);

    return this.withTransaction(this.pool, async (client) => {
      // 1) Pertenencia: la sanitización (si ya existe) debe ser de ESTA licencia.
      let sanitizacion = await this.sanitizationRepository.findByUuid(
        client,
        certificate.sanitizacionUuid,
      );
      if (sanitizacion && Number(sanitizacion.licencia_id) !== Number(licenciaId)) {
        throw new CertificateConflictError(
          'La sanitización pertenece a otra licencia',
        );
      }

      // 2) ¿Ya sincronizado? → idempotencia sin nuevo cobro.
      const existingCert = await this.certificateRepository.findByUuid(client, certificate.uuid);
      if (existingCert) {
        if (existingCert.hash_sha256 !== hashSha256) {
          throw new CertificateConflictError();
        }
        return {
          created: false,
          certificadoId: Number(existingCert.id),
          creditoConsumido: false,
          alreadySynced: true,
        };
      }

      // 3) Sanitización (creada aquí si es la primera vez que se ve, p. ej. offline).
      if (!sanitizacion) {
        sanitizacion = await this.sanitizationRepository.insert(client, {
          uuid: certificate.sanitizacionUuid,
          licenciaId,
          operadorId: certificate.operadorId,
          plantaId: certificate.plantaId,
          metodo: certificate.metodo,
          estado: 'COMPLETADA',
          origen: certificate.origen,
          inicioAt: certificate.inicioAt ?? null,
          finAt: certificate.finAt ?? null,
          creditoConsumidoAt: null, // offline: cobro pendiente (D2)
        });
        if (certificate.hardware) {
          await this.hardwareRepository.insert(client, {
            sanitizacionId: Number(sanitizacion.id),
            ...certificate.hardware,
          });
        }
      }

      // 4) Cobro idempotente (D2): solo si aún no estaba cobrada.
      let creditoConsumido = false;
      if (!sanitizacion.credito_consumido_at) {
        const updated = await this.creditRepository.consume(client, licenciaId);
        if (!updated) {
          throw new CreditInsufficientError(
            'Sin créditos para conciliar la sanitización offline',
          );
        }
        await this.sanitizationRepository.markCreditConsumed(
          client,
          Number(sanitizacion.id),
        );
        creditoConsumido = true;
      }

      // 5) Certificado idempotente por UNIQUE(uuid) (reintento seguro).
      const { id, created } = await this.certificateRepository.insertIdempotent(client, {
        sanitizacionId: Number(sanitizacion.id),
        uuid: certificate.uuid,
        hashSha256,
        payload,
        origen: certificate.origen,
      });

      return { created, certificadoId: id, creditoConsumido, alreadySynced: false };
    });
  }
}
