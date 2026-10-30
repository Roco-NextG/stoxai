-- Migración aditiva: alta de equipos por foto (ver brief-calibraciones-claude-code.md)
-- No modifica ni elimina columnas existentes. Ejecutar con backup previo
-- (/home/server/backup_postgres.sh).

ALTER TABLE equipos
  ADD COLUMN IF NOT EXISTS code TEXT,
  ADD COLUMN IF NOT EXISTS marca TEXT,
  ADD COLUMN IF NOT EXISTS modelo TEXT,
  ADD COLUMN IF NOT EXISTS numero_serie_norm TEXT,
  ADD COLUMN IF NOT EXISTS calibracion_externa BOOLEAN,
  ADD COLUMN IF NOT EXISTS proveedor_calibracion TEXT,
  ADD COLUMN IF NOT EXISTS origen TEXT DEFAULT 'manual';

-- "code" (ej. AC-01, Cur-01) es el identificador interno de laboratorio.
-- Único (sin distinguir mayúsculas/minúsculas) pero nullable, porque no hay
-- datos legacy que migrar todavía (solo 2 equipos en producción).
CREATE UNIQUE INDEX IF NOT EXISTS equipos_code_upper_idx
  ON equipos (upper(code))
  WHERE code IS NOT NULL;

-- Para detectar "similar" en numero_serie sin imponer UNIQUE (los seriales
-- del Excel tienen huecos, "Pending" y duplicados reales que no se pueden
-- limpiar de golpe).
CREATE INDEX IF NOT EXISTS equipos_marca_serie_norm_idx
  ON equipos (marca, numero_serie_norm);

-- Sesiones de alta/edición por foto pendientes de confirmación (flujo de
-- Telegram: la confirmación llega como un mensaje posterior al bot).
-- Solo guarda el JSON extraído, nunca la imagen.
CREATE TABLE IF NOT EXISTS alta_foto_sesiones (
  id SERIAL PRIMARY KEY,
  chat_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente',
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  expira_en TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS alta_foto_sesiones_chat_id_idx
  ON alta_foto_sesiones (chat_id);
