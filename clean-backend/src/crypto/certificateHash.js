/**
 * Verificación criptográfica de certificados (FIPS 180-4 SHA-256).
 * La canonicalización del payload es determinista (RFC 8785 de espíritu:
 * claves ordenadas, sin espacios) para que el mismo objeto produzca siempre
 * el mismo hash en cliente y servidor.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { CertificateHashError } from '../errors.js';

export const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

/** JSON canónico: claves ordenadas recursivamente, sin espacios. */
export function canonicalize(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const parts = keys.map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`);
  return `{${parts.join(',')}}`;
}

export function sha256Hex(input) {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function hashPayload(payload) {
  return sha256Hex(canonicalize(payload));
}

export function isValidSha256Hex(hash) {
  return typeof hash === 'string' && SHA256_HEX_REGEX.test(hash);
}

/**
 * Verifica que `expectedHash` coincida con el SHA-256 canónico de `payload`.
 * Lanza CertificateHashError si no coincide.
 */
export function verifyPayloadHash(payload, expectedHash) {
  if (!isValidSha256Hex(expectedHash)) {
    throw new CertificateHashError('Hash con formato inválido (se esperaba hex de 64)');
  }
  const actual = Buffer.from(hashPayload(payload), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new CertificateHashError('El hash no corresponde al payload recibido');
  }
  return expectedHash;
}
