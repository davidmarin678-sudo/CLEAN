/**
 * Validación y hashing de API Key (D3: nunca se almacena en claro).
 * La clave se valida con el regex estricto del PDF y se almacena como
 * SHA-256 hex de 64 caracteres en licencia.api_key_hash.
 */
import { createHash } from 'node:crypto';
import { InvalidApiKeyError } from '../errors.js';

/** Formato exigido por el PDF: ^[A-Za-z0-9_-]{32,64}$ */
export const API_KEY_REGEX = /^[A-Za-z0-9_-]{32,64}$/;

export function isValidApiKey(apiKey) {
  return typeof apiKey === 'string' && API_KEY_REGEX.test(apiKey);
}

export function assertValidApiKey(apiKey) {
  if (!isValidApiKey(apiKey)) {
    throw new InvalidApiKeyError();
  }
  return apiKey;
}

export function hashApiKey(apiKey, pepper) {
  assertValidApiKey(apiKey);
  const material = pepper ? `${pepper}:${apiKey}` : apiKey;
  return createHash('sha256').update(material, 'utf8').digest('hex');
}
