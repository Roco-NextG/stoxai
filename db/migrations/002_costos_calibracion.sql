-- Migración aditiva: costos de calibración y compra de equipos
-- Objetivo: dashboard de costo anual de calibraciones + valor de inversión en
-- equipos + histórico de ahorro por calibrar internamente vs con proveedor externo.
-- No borra ni renombra columnas existentes.

ALTER TABLE equipos
  ADD COLUMN IF NOT EXISTS po_price NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS costo_calibracion_anual NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS costo_referencia_externo NUMERIC(12,2);

ALTER TABLE calibraciones
  ADD COLUMN IF NOT EXISTS costo NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS tipo_calibracion TEXT;

ALTER TABLE calibraciones
  DROP CONSTRAINT IF EXISTS calibraciones_tipo_calibracion_check;

ALTER TABLE calibraciones
  ADD CONSTRAINT calibraciones_tipo_calibracion_check
  CHECK (tipo_calibracion IS NULL OR tipo_calibracion IN ('interna', 'externa'));
