/** Errores de dominio de la capa de datos. */

export class DomainError extends Error {
  constructor(message, { code, status } = {}) {
    super(message);
    this.name = new.target.name;
    this.code = code || 'DOMAIN_ERROR';
    this.status = status || 400;
  }
}

export class InvalidApiKeyError extends DomainError {
  constructor(message = 'API Key inválida') {
    super(message, { code: 'INVALID_API_KEY', status: 401 });
  }
}

export class LicenseNotFoundError extends DomainError {
  constructor(message = 'Licencia no encontrada') {
    super(message, { code: 'LICENSE_NOT_FOUND', status: 401 });
  }
}

export class LicenseInactiveError extends DomainError {
  constructor(message = 'Licencia inactiva o expirada') {
    super(message, { code: 'LICENSE_INACTIVE', status: 403 });
  }
}

export class CreditInsufficientError extends DomainError {
  constructor(message = 'Créditos insuficientes') {
    super(message, { code: 'CREDITO_INSUFICIENTE', status: 402 });
  }
}

export class CertificateConflictError extends DomainError {
  constructor(message = 'Conflicto: UUID de certificado ya registrado con contenido distinto') {
    super(message, { code: 'CERTIFICATE_CONFLICT', status: 409 });
  }
}

export class CertificateHashError extends DomainError {
  constructor(message = 'Hash SHA-256 del certificado no válido') {
    super(message, { code: 'CERTIFICATE_HASH_INVALID', status: 400 });
  }
}

export class InvalidCertificateError extends DomainError {
  constructor(message = 'Certificado inválido o incompleto') {
    super(message, { code: 'INVALID_CERTIFICATE', status: 400 });
  }
}
