# Slice de pruebas — QA, E2E y Seguridad de la Base de datos CLEAN v2.0

> **Tipo:** AFK (verificable sin interacción), con revisión HITL solo de hallazgos de seguridad
> **Bloqueado por:** DB-08 … DB-22 (esquema, repositorios, transacciones, servicios y endpoints `/auth`, `/credits/consume`, `/certificates/sync`)
> **Padre:** `PLAN.md` y `TASK.md` (tarea DB-31)
> **Formato:** adaptado de `skills-main` → `to-issues` (tracer bullet vertical) + `tdd` (comportamiento, no implementación)

## 1. Objetivo (tracer bullet)

Un único corte vertical que demuestra el camino completo y verificable:

```text
migración del esquema → repositorio PostgreSQL → transacción ACID → servicio → endpoint → red → pruebas automatizadas
```

El slice se considera entregado cuando una suite automatizada, ejecutable en CI contra PostgreSQL real, demuestra que la capa de datos es **correcta (QA), funcional de punta a punta (E2E) y segura (seguridad)** sin depender de detalles de implementación.

## 2. Estrategia de pruebas (pirámide)

| Nivel | Qué verifica | Herramienta propuesta |
|---|---|---|
| Contrato / integración (QA) | Restricciones, atomicidad, idempotencia, rollback, concurrencia | Node (Vitest/Jest) + PostgreSQL real (Testcontainers o docker-compose) + SQL de apoyo |
| E2E de API | Flujos completos autenticados online/offline | Supertest contra `server.js` con BD de prueba aislada |
| Propiedades / fuzz | Invariantes del dominio bajo entradas aleatorias | `fast-check` (property-based testing) |
| Mutación | Calidad de las pruebas en servicios críticos | Stryker (umbral de score) |
| Seguridad estática | Secretos, dependencias, patrones inseguros | gitleaks, `pnpm audit`/OSV-Scanner, ESLint + `eslint-plugin-security` |
| Seguridad dinámica | Inyección, authz, manejo de errores, TLS | OWASP ZAP (API scan baseline) + payloads manuales en BD desechable |
| Configuración endurecida | Roles mínimos, TLS, auditoría | Checklist CIS PostgreSQL + pruebas SQL de privilegios |

> Los tests verifican **comportamiento a través de interfaces públicas** (repositorios/servicios/endpoints), no métodos privados ni SQL interno (criterio `tdd/tests.md`). La BD de prueba es el doble de frontera preferido; los dobles in-memory solo se usan en pruebas de unidades puras de lógica, nunca para sustituir PostgreSQL en este slice.

## 3. Técnicas de diseño de pruebas

Mapeadas a **ISO/IEC/IEEE 29119-4:2021** (técnicas de prueba) y usadas para derivar los casos:

| Técnica | Aplicación en este dominio |
|---|---|
| Partición de equivalencia | API Key válida/inválida; licencia activa/expirada/inexistente; método `NVME_FORMAT`/`SATA_ERASE`; origen `ONLINE`/`OFFLINE` |
| Análisis de valores límite | Longitud de API Key 31/32/64/65; créditos 0/1/N; hash 63/64/65 caracteres; timestamp `fin < inicio` |
| Tabla de decisiones | Flujos de cobro: origen (online/offline) × ya cobrado (sí/no) × saldo (>0 / =0) |
| Transición de estados | `sanitizacion`: PENDIENTE → EN_PROGRESO → COMPLETADA/FALLIDA; `certificado`: PENDIENTE → SINCRONIZADO |
| Pareado (opcional) | método × tipo de disco × origen para smoke de matriz |
| Adivinanza de errores | SQLi en API Key/payload, doble sync, UUID reutilizado con contenido distinto, payload alterado tras firma |
| Testing por propiedades | `saldo ≥ 0` siempre; `#certificados ≤ #sanitizaciones`; unicidad de UUID/hash; reintento idempotente |
| Testing por mutación | Mutantes en `CreditService`, `CertificateSyncService` y `TransactionManager` deben morir |

## 4. Casos QA (integración con PostgreSQL real)

| ID | Escenario | Resultado esperado |
|---|---|---|
| QA-DB-001 | Ejecutar `sql/schema.sql` desde BD vacía y de nuevo | Ambas ejecuciones exitosas; 7 tablas presentes; sin duplicados (idempotencia) |
| QA-DB-002 | Insertar `licencia.creditos = -1`, `api_key_hash` con 63/65 chars o no-hex, `hash_sha256` inválido, UUID duplicado, FK inexistente, operador de otra planta, segundo `hardware_info` para una sanitización | Cada inserción rechazada por `CHECK`/`UNIQUE`/`FK`/`1:1`; ninguna fila parcial persistida |
| QA-DB-003 | Consumir crédito con saldo 3 → 2; con saldo 0 | Primera operación devuelve 2; la segunda falla controladamente y el saldo permanece 0 |
| QA-DB-004 | 20 consumos simultáneos con saldo 1 | Exactamente 1 éxito; saldo final 0; nunca negativo |
| QA-DB-005 | Transacción crédito + sanitización con fallo forzado en el registro posterior | Rollback completo: sin descuento y sin fila de `sanitizacion` |
| QA-DB-006 | Sync offline de certificado cuya sanitización tiene `credito_consumido_at IS NULL` | Se descuenta 1 crédito, se marca `credito_consumido_at`, se inserta certificado |
| QA-DB-007 | Reintento del mismo sync (mismo UUID y hash) | Respuesta idempotente: 1 sola fila, **cero** descuentos adicionales |
| QA-DB-008 | Sync de sanitización ya cobrada online | Certificado insertado sin nuevo descuento |
| QA-DB-009 | Mismo UUID de certificado con payload/hash distintos | Conflicto de dominio; el certificado original queda intacto |
| QA-DB-010 | Ejecutar seed de desarrollo dos veces | Sin duplicados ni credenciales reales |
| QA-DB-011 | `EXPLAIN` de búsquedas críticas (API Key, UUID, hash) | Plan usa índice (sin seq scan sobre tablas grandes) |
| QA-DB-012 | Sync offline con saldo 0 | Error `CREDITO_INSUFICIENTE`; sin escrituras parciales; saldo intacto |

## 5. Casos E2E (API completa)

| ID | Flujo | Resultado esperado |
|---|---|---|
| E2E-DB-001 | `POST /auth` con API Key válida | Autenticación correcta; la respuesta y los logs **no contienen** la clave en claro ni el hash |
| E2E-DB-002 | `POST /auth` con API Key de 31/65 chars o caracteres fuera del regex | Rechazo 400/401 sin consultar la BD ni filtrar SQL |
| E2E-DB-003 | `POST /credits/consume` con saldo ≥ 1 | 2xx; saldo oficial refleja el descuento; se registra la sanitización con cobro |
| E2E-DB-004 | `POST /credits/consume` con saldo 0 o licencia expirada | Error controlado; saldo sin cambios |
| E2E-DB-005 | Online: consume + `POST /certificates/sync` con payload y hash válidos | Certificado persistido; hash servidor = hash cliente; sincronizado |
| E2E-DB-006 | Offline: sync de sanitización sin cobro previo con saldo ≥ 1 | Certificado persistido + 1 crédito consumido idempotente |
| E2E-DB-007 | Offline: mismo certificado reenviado (2.ª vez) | 2xx idempotente; sin segundo descuento; 1 fila |
| E2E-DB-008 | Offline: sync con saldo 0 | Error de crédito; certificado NO persistido en BD (queda pendiente en USB) |
| E2E-DB-009 | Sync con payload alterado o hash no coincidente | Rechazo 4xx; nada persistido |
| E2E-DB-010 | API Key de la empresa A intenta consumir/sincronizar recursos de la empresa B | 403/404 controlado; sin fuga de datos de tenant (aislamiento multiempresa) |

## 6. Casos de seguridad

| ID | Verificación | Resultado esperado / control |
|---|---|---|
| SEC-DB-001 | Inyección SQL en API Key y campos del certificado (`'; DROP TABLE licencia; --`, bytes nulos, unicode) | Validación de regex/JSON rechaza; ninguna ejecución; tablas intactas (parámetros `$1`, nunca concatenación) |
| SEC-DB-002 | Enumeración de API Keys inexistentes vs formato inválido | Respuestas indistinguibles en contenido y tiempo aproximado; sin filtrado de existencia |
| SEC-DB-003 | Secretos en el repositorio y en logs | `gitleaks` sin hallazgos; captura de logs sin `PGPASSWORD`, API Key ni hash |
| SEC-DB-004 | TLS obligatorio | Con `PGSSLMODE=require`, una conexión sin TLS falla; con `verify-full`, CA incorrecta falla (CIS PostgreSQL: conexiones cifradas) |
| SEC-DB-005 | Privilegios mínimos de la BD | Rol de aplicación NO puede `CREATE`/`DROP`/`ALTER` ni superusuario; migraciones con rol separado |
| SEC-DB-006 | Fuga de errores internos | Error de BD forzado → respuesta 5xx genérica sin SQL, sin credenciales, sin stack trace |
| SEC-DB-007 | Integridad criptográfica del certificado | SHA-256 verificado con canonicalización; cualquier modificación posterior al payload lo rechaza |
| SEC-DB-008 | Dependencias y estáticos | `pnpm audit`/OSV sin `high`/`critical`; ESLint con reglas de seguridad sin violaciones |
| SEC-DB-009 | Escaneo dinámico de la API | OWASP ZAP API scan baseline: 0 hallazgos *high* (los *medium* requieren revisión HITL) |
| SEC-DB-010 | Auditoría | Eventos de autenticación fallida y consumo de crédito registrados (pgAudit o logs estructurados) sin datos sensibles |
| SEC-DB-011 | Fuerza bruta / abuso de consumo | Límite de intentos y/o backoff en `/auth` y `/credits/consume`; sin posibilidad de agotar créditos por retry |

## 7. Gates de calidad (definition of done)

- [ ] Todas las suites (QA, E2E, seguridad) en verde contra PostgreSQL real en CI.
- [ ] Cobertura de la capa de datos ≥ 80 % líneas / ≥ 70 % ramas; **100 %** de rutas críticas (crédito, sync, transacciones).
- [ ] Score de mutación ≥ 60 % en `CreditService`, `CertificateSyncService` y `TransactionManager` (Stryker).
- [ ] `gitleaks`: 0 hallazgos. `pnpm audit`/OSV: 0 `high`/`critical`.
- [ ] OWASP ZAP API scan: 0 `high`; `medium` con revisión HITL y aceptación documentada.
- [ ] Prueba de privilegios: el rol de aplicación no puede ejecutar DDL.
- [ ] Evidencia archivada (ISO/IEC/IEEE 29119-3): reporte de suite, plan de cobertura, reporte ZAP, salida de mutación, checklist CIS aplicado.

## 8. Relación con estándares consolidados

| Estándar / referencia | Uso en el slice |
|---|---|
| **OWASP ASVS 5.0.0** (mayo 2025, estable) | Base de verificación de seguridad: autenticación, validación de datos, manejo de errores, protecciones generales |
| **OWASP API Security Top 10 (2023)** y cheat sheets (SQL Injection Prevention, Cryptographic Storage, Secrets) | Diseño de los casos SEC-DB-001…011 |
| **NIST SP 800-88r2** (sept. 2025; reemplaza a r1) | Aseguramiento de la sanitización: integridad e inmutabilidad del certificado como evidencia |
| **NIST SP 800-53 Rev. 5** (controles AC, AU, IA, SC, SI) y **SP 800-218 (SSDF)** | Privilegios mínimos, auditoría, gestión de secretos, desarrollo seguro |
| **CIS PostgreSQL Benchmarks** (PG 16 v1.1.0, PG 17 v1.0.0, PG 18 v1.0.1) | Checklist de endurecimiento: TLS, autenticación, contraseñas, logging/auditoría, privilegios |
| **ISO/IEC/IEEE 29119-1:2022 / -2:2021 / -3:2021 / -4:2021 / -5:2024** | Conceptos, proceso, documentación y técnicas de prueba del slice |
| **ISO/IEC 25010:2023** | Modelo de calidad: confiabilidad, seguridad, mantenibilidad, eficiencia |
| **FIPS 180-4** y **RFC 8785** | SHA-256 y canonicalización JSON para la verificación de certificados |
| **Gray & Reuter (1993)**; **Helland, “Idempotence Is Not a Medical Condition” (2016)** | Fundamento ACID e idempotencia de sync/reintentos |
| **Claessen & Hughes (ICFP 2000)**; **DeMillo, Lipton & Sayward (1978)** | Testing por propiedades y testing por mutación como técnica científica de validez |

## 9. Referencias

- OWASP ASVS 5.0.0 (estable): https://asvs.owasp.org/ · https://github.com/OWASP/ASVS/releases/tag/v5.0.0_release
- NIST SP 800-88r2, *Guidelines for Media Sanitization* (26-sep-2025): https://doi.org/10.6028/NIST.SP.800-88r2
- CIS PostgreSQL Benchmarks: https://www.cisecurity.org/benchmark/postgresql
- ISO/IEC/IEEE 29119 series: https://www.iso.org/committee/45086/x/catalogue/
- ISO/IEC 25010:2023: https://www.iso.org/standard/35736.html
- OWASP API Security Top 10: https://owasp.org/API-Security/
- PostgreSQL: roles/privilegios, TLS (`sslmode`), concurrencia y `ON CONFLICT`: https://www.postgresql.org/docs/current/
