# Reporte de mutación — capa de datos (DB-31)

Metodología: mutación manual sobre el código crítico de servicios/crypto
(ISO/IEC 29119-8, sustitución de operadores). Cada mutante se aplica,
se ejecuta la suite relevante y se revierte. **Mutante eliminado** = la
suite falla (el test detecta el cambio de comportamiento).

| # | Mutante | Archivo | Suite ejecutada | Resultado |
|---|---------|---------|-----------------|-----------|
| M1 | `creditos > 0` → `creditos >= 0` (permite saldo negativo) | `src/repositories/postgres/creditRepository.js` | `credit-flow.test.js` | **eliminado** (3 fallos) |
| M2 | `verifyPayloadHash` sin comparación (`if (false)`) | `src/crypto/certificateHash.js` | `security.test.js` + `certificate-sync.test.js` | **eliminado** (3 fallos) |
| M3 | `assertValidApiKey` → `void apiKey` en `apiKey.js` y `authService.js` | `src/crypto/apiKey.js`, `src/services/authService.js` | `auth.test.js` + `e2e.test.js` | **eliminado** (12 fallos) |

**Tasa de mutación: 3/3 = 100 %** en las tres zonas críticas definidas
para el gate (≥60 %): consumo de créditos, verificación de hash y
validación de API Key. Logs originales en `evidence/mutations/`.

Nota: un primer intento de M3 sobre `authService.js` en solitario sobrevivió
porque `hashApiKey` también valida el formato (defensa en profundidad); el
mutante equivalente real exige neutralizar ambos puntos, como se hizo.
