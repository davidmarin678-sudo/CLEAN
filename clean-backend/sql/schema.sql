-- =====================================================================
-- clean-backend — esquema canónico de CLEAN v2.0 (7 tablas)
-- Idempotente: puede ejecutarse sobre una BD vacía o ya poblada.
-- Rol: este archivo debe ejecutarse con el rol de MIGRACIONES (DDL),
--      nunca con el rol de aplicación (solo DML).
-- =====================================================================

-- 1) empresa ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS empresa (
  id          BIGSERIAL PRIMARY KEY,
  nombre      TEXT        NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2) licencia ----------------------------------------------------------------
-- D3: la API Key NUNCA se guarda en claro; solo su SHA-256 hex.
CREATE TABLE IF NOT EXISTS licencia (
  id            BIGSERIAL PRIMARY KEY,
  empresa_id    BIGINT      NOT NULL REFERENCES empresa (id) ON DELETE RESTRICT,
  api_key_hash  CHAR(64)    NOT NULL UNIQUE
                              CHECK (api_key_hash ~ '^[0-9a-f]{64}$'),
  creditos      INTEGER     NOT NULL DEFAULT 0 CHECK (creditos >= 0),
  estado        TEXT        NOT NULL DEFAULT 'ACTIVA'
                              CHECK (estado IN ('ACTIVA', 'SUSPENDIDA', 'EXPIRADA')),
  expira_at     TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_licencia_empresa ON licencia (empresa_id);

-- 3) planta ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS planta (
  id          BIGSERIAL PRIMARY KEY,
  empresa_id  BIGINT      NOT NULL REFERENCES empresa (id) ON DELETE RESTRICT,
  nombre      TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, nombre)
);
CREATE INDEX IF NOT EXISTS idx_planta_empresa ON planta (empresa_id);

-- 4) operador ----------------------------------------------------------------
-- D4: cada operador pertenece a UNA planta (planta 1—N operador).
-- UNIQUE (id, planta_id) habilita la FK compuesta desde sanitizacion.
CREATE TABLE IF NOT EXISTS operador (
  id          BIGSERIAL PRIMARY KEY,
  planta_id   BIGINT      NOT NULL REFERENCES planta (id) ON DELETE RESTRICT,
  nombre      TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, planta_id)
);
CREATE INDEX IF NOT EXISTS idx_operador_planta ON operador (planta_id);

-- 5) sanitizacion ------------------------------------------------------------
-- Evento de borrado: controla cobro (D2), origen online/offline y evidencia.
CREATE TABLE IF NOT EXISTS sanitizacion (
  id                    BIGSERIAL PRIMARY KEY,
  uuid                  UUID        NOT NULL UNIQUE,
  licencia_id           BIGINT      NOT NULL REFERENCES licencia (id) ON DELETE RESTRICT,
  operador_id           BIGINT      NOT NULL,
  planta_id             BIGINT      NOT NULL,
  metodo                TEXT        NOT NULL
                                      CHECK (metodo IN ('NVME_FORMAT', 'SATA_ERASE')),
  estado                TEXT        NOT NULL DEFAULT 'PENDIENTE'
                                      CHECK (estado IN ('PENDIENTE', 'EN_PROGRESO',
                                                        'COMPLETADA', 'FALLIDA', 'CANCELADA')),
  origen                TEXT        NOT NULL
                                      CHECK (origen IN ('ONLINE', 'OFFLINE')),
  inicio_at             TIMESTAMPTZ,
  fin_at                TIMESTAMPTZ,
  credito_consumido_at  TIMESTAMPTZ, -- NULL = offline pendiente de cobro (D2)
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- FK compuesta: el operador debe pertenecer a la planta registrada (D4)
  FOREIGN KEY (operador_id, planta_id)
      REFERENCES operador (id, planta_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CHECK (fin_at IS NULL OR inicio_at IS NULL OR fin_at >= inicio_at)
);
CREATE INDEX IF NOT EXISTS idx_sanitizacion_licencia ON sanitizacion (licencia_id);
CREATE INDEX IF NOT EXISTS idx_sanitizacion_estado    ON sanitizacion (estado);
CREATE INDEX IF NOT EXISTS idx_sanitizacion_fechas    ON sanitizacion (created_at);

-- 6) hardware_info -----------------------------------------------------------
-- D4: 1:1 con sanitizacion — snapshot inmutable de telemetría por evento.
CREATE TABLE IF NOT EXISTS hardware_info (
  id              BIGSERIAL PRIMARY KEY,
  sanitizacion_id BIGINT      NOT NULL UNIQUE
                                REFERENCES sanitizacion (id) ON DELETE RESTRICT,
  tipo_disco      TEXT        NOT NULL CHECK (tipo_disco IN ('NVME', 'SATA')),
  fabricante      TEXT,
  modelo          TEXT,
  serial          TEXT,
  capacidad_bytes BIGINT      CHECK (capacidad_bytes IS NULL OR capacidad_bytes > 0),
  firmware        TEXT,
  telemetria      JSONB       NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7) certificado -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS certificado (
  id               BIGSERIAL PRIMARY KEY,
  sanitizacion_id  BIGINT      NOT NULL UNIQUE REFERENCES sanitizacion (id) ON DELETE RESTRICT,
  uuid             UUID        NOT NULL UNIQUE,
  hash_sha256      CHAR(64)    NOT NULL UNIQUE
                                CHECK (hash_sha256 ~ '^[0-9a-f]{64}$'),
  payload          JSONB       NOT NULL,
  origen           TEXT        NOT NULL CHECK (origen IN ('ONLINE', 'OFFLINE')),
  sincronizado_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Índice parcial: certificados pendientes de conciliar (Store & Forward)
CREATE INDEX IF NOT EXISTS idx_certificado_pendiente
    ON certificado (sanitizacion_id) WHERE sincronizado_at IS NULL;

-- =====================================================================
-- Seed de DESARROLLO (idempotente). Nunca usar en producción.
-- API Key de prueba: CLEAN-DEV-KEY-0123456789abcdef012345 (36 chars)
-- Su SHA-256: 6500a037b33701a0d8eff7ed75f4ca920b6720f2db073e7b2655b42fdfed49a7
-- =====================================================================
INSERT INTO empresa (nombre)
VALUES ('CLEAN DEMO')
ON CONFLICT (nombre) DO NOTHING;

INSERT INTO licencia (empresa_id, api_key_hash, creditos, estado)
SELECT e.id,
       '6500a037b33701a0d8eff7ed75f4ca920b6720f2db073e7b2655b42fdfed49a7',
       100,
       'ACTIVA'
FROM empresa e
WHERE e.nombre = 'CLEAN DEMO'
  AND NOT EXISTS (
    SELECT 1 FROM licencia l WHERE l.api_key_hash =
      '6500a037b33701a0d8eff7ed75f4ca920b6720f2db073e7b2655b42fdfed49a7'
  );
