# clean-backend — Capa de Base de datos (CLEAN v2.0)

Módulo 1 del monorepo CLEAN: API en la nube + PostgreSQL. Este directorio
contiene **la capa de base de datos** implementada desde cero según la
especificación `Arquitectura y Estructura de Directorios - CLEAN v2.0.pdf`.

## Estructura

```text
clean-backend/
├── .env.example              # Plantilla de variables (el .env real nunca se versiona)
├── sql/
│   ├── schema.sql            # Bootstrap idempotente: 7 tablas + índices + seed
│   └── migrations/           # Migraciones versionadas (append-only)
├── scripts/
│   ├── apply-schema.js       # Aplica sql/schema.sql
│   ├── migrate.js            # Runner: baseline + migraciones versionadas
│   └── reset-db.js           # Reinicia el esquema (solo dev/test)
├── src/
│   ├── config/env.js         # Configuración fail-fast + mapeo PGSSLMODE → ssl
│   ├── db.js                 # Único dueño de pg.Pool, withTransaction, healthCheck
│   ├── container.js          # Composition root (DIP): inyecta repos en servicios
│   ├── errors.js             # Errores de dominio
│   ├── crypto/               # API Key hasheada y SHA-256 canónico de certificados
│   ├── repositories/
│   │   ├── contracts/        # Puertos (interfaces) por consumidor (ISP)
│   │   └── postgres/         # Adaptadores SQL parametrizado
│   └── services/             # Casos de uso: auth, créditos, sync de certificados
├── tests/                    # Pruebas de comportamiento contra PostgreSQL real
└── docs/testing/             # Slice QA/E2E/Seguridad con estándares
```

## Puesta en marcha

```bash
corepack enable               # habilita pnpm (gestor fijado en packageManager)
cp .env.example .env          # ajustar credenciales
pnpm install                  # instala desde pnpm-lock.yaml
pnpm run db:migrate            # baseline + migraciones (idempotente)
pnpm run db:schema             # solo aplicar sql/schema.sql
pnpm run db:reset              # reiniciar esquema (nunca en producción)
pnpm run db:roles              # roles y privilegios mínimos (requiere superuser)
pnpm run db:backup-smoke       # pg_dump → restore en BD temporal → verificación
pnpm test                      # suite completa (requiere PostgreSQL real)
```

Los tests usan la BD indicada en el entorno (por defecto `clean_test` en
`127.0.0.1:5433` si no hay `.env` de pruebas). `pnpm run test:qa` ejecuta solo
la suite de integridad/flujo; `pnpm run test:security` la de seguridad.

> **Gestor de paquetes:** el proyecto usa **pnpm 12** (ADR-0001). El gestor
> está fijado en el campo `packageManager` de `package.json`; no usar `npm`
> ni `yarn` (romperían la reproducibilidad del lockfile).

## Decisiones de diseño (SOLID)

| Principio | Aplicación concreta |
|---|---|
| **SRP** | `db.js` solo gestiona conexiones; cada repositorio encapsula el SQL de una entidad; servicios contienen reglas de negocio; `crypto/` solo criptografía. |
| **OCP** | Evolución por migraciones versionadas y nuevos métodos/adaptadores sin modificar contratos existentes. |
| **LSP** | Los adaptadores cumplen los puertos de `src/repositories/contracts/` con la misma semántica de errores (p. ej. `consume` devuelve `null` si no hay saldo). |
| **ISP** | Puertos pequeños por consumidor: `CreditPort`, `AuthPort`, `SanitizationPort`, `HardwarePort`, `CertificatePort`. |
| **DIP** | Servicios reciben puertos por constructor; `container.js` es el único lugar que une adaptadores con servicios. Ningún servicio importa `pg` ni `db.js`. |

### Decisiones de dominio

- **D1 — desde cero:** no existía código previo; el PDF es la especificación.
- **D2 — cobro de créditos:** online se descuenta al iniciar
  (`UPDATE ... WHERE creditos > 0 RETURNING`); offline se descuenta **al
  conciliar** el certificado, marcando `sanitizacion.credito_consumido_at`.
  Los reintentos son idempotentes: nunca hay doble descuento ni saldo negativo.
- **D3 — API Key hasheada:** el regex `^[A-Za-z0-9_-]{32,64}$` se valida
  antes de tocar la BD; se almacena solo `licencia.api_key_hash` (SHA-256 hex).
- **D4 — relaciones:** `planta 1—N operador` (FK compuesta en
  `sanitizacion`), `hardware_info 1—1 sanitizacion` (snapshot por evento).

## Estándares de pruebas

El slice completo está en `docs/testing/SLICE-DB-QA-E2E-SECURITY.md`
(OWASP ASVS 5.0.0, NIST SP 800-88r2, CIS PostgreSQL, ISO/IEC/IEEE 29119).
Las pruebas verifican **comportamiento a través de interfaces públicas**,
contra PostgreSQL real, sin mocks internos.

## Trazabilidad requisitos → pruebas (R1–R10)

| Req. | Requisito (PDF) | Prueba(s) |
|---|---|---|
| R1 | 7 tablas | `db-integrity` QA-DB-001 |
| R2 | `schema.sql` con CHECK/UNIQUE/índices/seed | QA-DB-001, QA-DB-002, QA-DB-010, QA-DB-011 |
| R3 | `db.js` pool + `PGSSLMODE` SSL | `security` SEC-DB-004 (+ `healthCheck` en `db.js`) |
| R4 | Regex estricta de API Key | `auth` E2E-DB-001, E2E-DB-002, SEC-DB-001 |
| R5 | Descuento atómico de créditos | `credit-flow` QA-DB-003, QA-DB-004, propiedad |
| R6 | Verificación SHA-256 | `security` SEC-DB-007, `certificate-sync` (hash alterado) |
| R7 | Idempotencia Store & Forward | QA-DB-006, QA-DB-007, QA-DB-009, QA-DB-009b |
| R8 | Saldo oficial solo en la BD | `auth` E2E-DB-001 (sin saldo en cliente) |
| R9 | Certificado offline conciliado | QA-DB-006, QA-DB-012 |
| R10 | Transacciones ACID | QA-DB-005 (rollback), QA-DB-004 (concurrencia) |

## Seguridad

- Credenciales solo en `.env` (ignorado por git); `.env.example` sin secretos.
- SQL siempre parametrizado; sin concatenación de valores (SEC-DB-001).
- Rol de aplicación sin DDL (SEC-DB-005, prueba automática).
- Errores de dominio sin fugas de SQL ni credenciales.
- Verificación de hash con comparación constante (`timingSafeEqual`).

## Estado

- ✅ Esquema, pool, transacciones, repositorios, servicios y pruebas QA/seguridad.
- ⏳ Endpoints HTTP (`/auth`, `/credits/consume`, `/certificates/sync`) y
  pruebas E2E sobre red (pendiente de DB-18).
