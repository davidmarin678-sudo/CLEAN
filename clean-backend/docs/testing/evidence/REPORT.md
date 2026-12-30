# Informe de pruebas — capa de datos CLEAN v2.0 (ISO/IEC/IEEE 29119-3)

- **Fecha:** 2026-12-29
- **Nivel:** integración/aceptación contra PostgreSQL real (sin mocks)
- **Entorno:** PostgreSQL 18.3 (127.0.0.1:5433, BD `clean_test`), Node v24.24.0,
  Linux x64. En CI: PostgreSQL 18 en contenedor (`.github/workflows/ci.yml`).
- **Spec:** `Arquitectura y Estructura de Directorios - CLEAN v2.0.pdf`, módulo 1.
- **Slice:** `../SLICE-DB-QA-E2E-SECURITY.md`

## Resultado global

| Métrica | Valor | Gate | Estado |
|---|---|---|---|
| Pruebas totales | 44 | — | ✅ |
| Aprobadas / fallidas | 44 / 0 | 0 fallos | ✅ |
| Cobertura de líneas | 94.30 % | ≥ 80 % | ✅ |
| Cobertura servicios (auth/sync/credit) | 100 / 100 / 90.91 % | ≥ 70 % | ✅ |
| Mutantes eliminados | 3/3 (100 %) | ≥ 60 % | ✅ |
| `npm audit` (high/critical) | 0 | 0 | ✅ |
| Secretos en el árbol | 0 reales (solo fixtures de prueba) | 0 | ✅ |
| Privilegios mínimos (SEC-DB-005) | rol de app sin DDL, verificado | verificado | ✅ |
| ZAP (seguridad dinámica) | job `zap-baseline` en CI (schedule) | 0 high | ⏳ en CI |

> **Post-migración (mismo día):** el gestor de paquetes cambió de npm a
> pnpm 12 (ADR-0001). Re-verificado con pnpm: suite **44/44**,
> `pnpm audit` → *No known vulnerabilities found*, `--frozen-lockfile` OK,
> `db:migrate` y `db:backup-smoke` OK. Versiones resueltas idénticas a npm.

## Distribución de las pruebas

| Suite | Casos | Archivo |
|---|---|---|
| Integridad del esquema (QA-DB-001/002/010/011) | 4 | `tests/db-integrity.test.js` |
| Flujo de créditos (QA-DB-003/004/005 + propiedad) | 4 | `tests/credit-flow.test.js` |
| Sync de certificados (QA-DB-006…009/012) | 9 | `tests/certificate-sync.test.js` |
| API Key y auth (E2E-DB-001/002, SEC-DB-001) | 5 | `tests/auth.test.js` |
| Seguridad config/crypto/roles (SEC-DB-003/004/005/007) | 4 | `tests/security.test.js` |
| E2E sobre red (E2E-DB-001…010, SEC-DB-006) | 9 | `tests/e2e.test.js` |
| Contrato de puertos (LSP, DB-28) | 10 | `tests/contract.test.js` |
| Healthcheck | 1 | `tests/e2e.test.js` (incluido) |

## Rastreo de evidencias (archivos en `evidence/`)

- `test-run-20261229.log` — salida completa de la suite (44/44).
- `coverage-20261229.log` — informe de cobertura por archivo.
- `npm-audit-20261229.txt` — `found 0 vulnerabilities`.
- `mutations/REPORT.md` + `mutations/*.log` — mutantes M1–M3 y su detección.

## Desviaciones / notas

1. **gitleaks y ZAP no pudieron ejecutarse localmente** (sin acceso de red a
   GitHub desde el entorno de desarrollo). Sustituidos por: barrido manual de
   secretos (0 hallazgos reales) y job `gitleaks-action` + `zap-baseline`
   configurados en CI.
2. El gate de mutación se cubrió con mutación manual dirigida a las tres zonas
   críticas acordadas (consumo de créditos, hash de certificado, formato de
   API Key); tasa observada 100 %.
3. La suite corre contra PostgreSQL real: cualquier error de tipos, restricción
   o concurrencia se manifiesta de forma fiel (no hay dobles de memoria).
