-- Migración aditiva: resto de campos del Excel "Test and Measurement Equipment"
-- (todas las columnas D-Y salvo A-C "Localizado?/Dónde?/In CB?", que no se
-- consideran necesarias, y "Out of calibration?" computada por fecha).
-- No borra ni renombra columnas existentes.

ALTER TABLE equipos
  ADD COLUMN IF NOT EXISTS area TEXT,
  ADD COLUMN IF NOT EXISTS ubicacion_detalle TEXT,
  ADD COLUMN IF NOT EXISTS performances TEXT,
  ADD COLUMN IF NOT EXISTS calibracion_modo TEXT,
  ADD COLUMN IF NOT EXISTS requiere_proveedor_especifico BOOLEAN,
  ADD COLUMN IF NOT EXISTS requiere_acreditacion_enac BOOLEAN,
  ADD COLUMN IF NOT EXISTS sin_calibracion BOOLEAN,
  ADD COLUMN IF NOT EXISTS intervalo_calibracion_anios NUMERIC(4,1),
  ADD COLUMN IF NOT EXISTS observaciones TEXT,
  ADD COLUMN IF NOT EXISTS equipo_master BOOLEAN,
  ADD COLUMN IF NOT EXISTS fecha_compra DATE,
  ADD COLUMN IF NOT EXISTS numero_po TEXT,
  -- Decisión manual: el equipo no se calibra porque no está en uso.
  -- Debe excluirse de costos de calibración y del % de cumplimiento anual.
  ADD COLUMN IF NOT EXISTS fuera_de_calibracion BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE equipos
  DROP CONSTRAINT IF EXISTS equipos_calibracion_modo_check;

ALTER TABLE equipos
  ADD CONSTRAINT equipos_calibracion_modo_check
  CHECK (calibracion_modo IS NULL OR calibracion_modo IN ('alone', 'combined'));
