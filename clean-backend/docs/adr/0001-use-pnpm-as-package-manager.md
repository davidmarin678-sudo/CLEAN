# ADR-0001: pnpm como gestor de paquetes de clean-backend

- **Estado:** Aceptado
- **Fecha:** 2026-12-29
- **Contexto:** Migración inicial de dependencias del módulo 1 (capa de datos)
  de CLEAN v2.0. Se partía de `npm` con `package-lock.json` (104 paquetes
  resueltos, 0 con scripts de instalación).

## Decisión

Usar **pnpm 12** como único gestor de paquetes de `clean-backend/`, con la
versión fijada en el campo `packageManager` de `package.json`
(`pnpm@12.31.0`, gestionado por corepack) y `pnpm-lock.yaml` como único
lockfile versionado.

## Por qué

1. **Bloqueo de scripts de instalación de dependencias por defecto**
   (`pnpm approve-builds` / `onlyBuiltDependencies`). Los `postinstall` son el
   vector clásico de ataques de cadena de suministro; con pnpm un paquete
   nuevo no ejecuta código al instalarse hasta que se aprueba explícitamente.
2. **Sin dependencias fantasma**: la estructura estricta de `node_modules`
   (symlinks al store, sin hoisting) hace que solo lo declarado en
   `package.json` sea importable — elimina la clase de bug "funciona en dev
   porque alguien depende de algo que no declaré".
3. **Store content-addressable verificado** (`~/.local/share/pnpm/store/v11`):
   piezas identificadas por hash de integridad, reutilizables entre proyectos.
4. Reproducibilidad: `pnpm install --frozen-lockfile` en CI falla ante cualquier
   desviación entre `package.json` y el lockfile.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Mantener `npm ci` | Reproducible, pero sin bloqueo de scripts de instalación ni protección contra dependencias fantasma; el coste de migrar ahora (6 deps, sin workspaces) es mínimo y crece después |
| yarn | Sin ventaja sobre pnpm en seguridad; otro ecosistema de lockfile |
| bun | Exceso para una capa de datos estable; madurez de CI menor |

## Consecuencias

- **CI**: `pnpm/action-setup@v4` debe ejecutarse **antes** de
  `actions/setup-node` con `cache: pnpm` (orden obligatorio).
- **Colaboradores**: habilitar con `corepack enable` (Node ≥ 18/20/24).
- `package-lock.json` queda ignorado para evitar reinstalaciones accidentales
  con npm; el campo `packageManager` impide desviaciones de versión.
- `pnpm audit` consulta la misma base de avisos que `npm audit` (no cambia el
  gate de vulnerabilidades: 0 `high`/`critical`).
- Comandos de documentación y scripts: `pnpm run <script>` en lugar de
  `npm run <script>`; los `scripts` de `package.json` no cambian.
