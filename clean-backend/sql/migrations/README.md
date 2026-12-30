# Migraciones versionadas

- El **baseline** es `sql/schema.sql` (idempotente): crea las 7 tablas, índices
  y seed de desarrollo. El runner (`npm run db:migrate`) lo aplica una sola vez
  y lo registra como `0000_baseline` en `schema_migrations`.
- Los cambios futuros van en archivos `NNN_descripcion.sql` (orden léxico),
  **append-only**: una migración aplicada nunca se edita (OCP).
- Cada migración se ejecuta en su propia transacción; si falla, se revierte
  completa y no se registra.
- Ejecutar con el **rol de migraciones** (DDL), nunca con el rol de
  aplicación (solo DML).
