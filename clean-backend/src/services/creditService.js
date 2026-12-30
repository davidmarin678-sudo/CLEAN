/**
 * Caso de uso: consumo de créditos (R5).
 * SRP: orquesta el descuento atómico y traduce "sin saldo" a error de dominio.
 * DIP: recibe CreditPort inyectado; no conoce PostgreSQL.
 */
import { CreditInsufficientError } from '../errors.js';

export class CreditService {
  /** @param {{ pool: object, creditRepository: { consume: Function, getBalance: Function } }} deps */
  constructor({ pool, creditRepository }) {
    this.pool = pool;
    this.creditRepository = creditRepository;
  }

  /**
   * Descuenta un crédito de forma atómica (sentencia única).
   * Lanza CreditInsufficientError si el saldo es 0 o la licencia no está activa.
   * @returns {Promise<number>} saldo restante
   */
  async consume(licenciaId) {
    const updated = await this.creditRepository.consume(this.pool, licenciaId);
    if (!updated) {
      throw new CreditInsufficientError();
    }
    return Number(updated.creditos);
  }

  /** Consumo compuesto: participa en la transacción del llamante (sin COMMIT propio). */
  async consumeInTransaction(client, licenciaId) {
    const updated = await this.creditRepository.consume(client, licenciaId);
    if (!updated) {
      throw new CreditInsufficientError();
    }
    return Number(updated.creditos);
  }

  async balance(licenciaId) {
    const license = await this.creditRepository.getBalance(this.pool, licenciaId);
    if (!license) {
      throw new CreditInsufficientError('Licencia no encontrada');
    }
    return Number(license.creditos);
  }
}
