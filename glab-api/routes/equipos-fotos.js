const express = require('express');
const router = express.Router();
const pool = require('../db');

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const MODEL = 'claude-sonnet-5';
const MAX_IMAGES = 3;

const EXTRACTION_PROMPT = `Eres un asistente de inventario de laboratorio. Vas a recibir entre 1 y 3 fotos de un equipo de medición: puede venir el panel/carcasa, la placa de fábrica y la etiqueta de código interno en fotos separadas.

Tu única tarea es transcribir literalmente lo que está escrito/grabado en la placa o el equipo. Reglas estrictas:
- Transcribe EXACTAMENTE lo que ves, letra por letra. Nunca inventes, completes, ni corrijas un dato que no se lea con claridad.
- Si un campo no es legible o no aparece en la foto, su valor debe ser null (no una cadena vacía, no un placeholder).
- Si hay caracteres ambiguos (0 vs O, 1 vs I, 5 vs S, 8 vs B, etc.), transcribe tu mejor lectura pero bájale la confianza a ese campo y menciónalo en "notas".
- No deduzcas el fabricante o modelo a partir del tipo de equipo si no está escrito en la foto.

Dos identificadores NUNCA se mezclan, son campos distintos:
- "numero_serie": el serial de fábrica del fabricante (viene en la placa/etiqueta original del equipo, a veces junto a un código de barras, "S/N", "Serial No.", etc.).
- "code": el código interno de inventario del laboratorio. Suele ser una etiqueta blanca pegada aparte (no de fábrica), con un formato corto tipo prefijo + número, por ejemplo "DC-16", "Cur-05", "AC-01", "Prob-04". Si ves una etiqueta con ese patrón, repórtala en "code" aunque no sepas si es "el" serial — nunca la pongas en "numero_serie".
- Si solo hay un identificador visible y no es evidente si es de fábrica o del laboratorio, repórtalo en el campo que mejor corresponda según su apariencia (etiqueta impresa/pegada a mano = "code"; grabado o etiqueta original de fábrica = "numero_serie") y explica tu razonamiento en "notas".

Responde ÚNICAMENTE con este JSON, sin texto adicional, sin markdown:
{
  "device": string|null,
  "manufacturer_model": string|null,
  "numero_serie": string|null,
  "code": string|null,
  "confianza": { "device": "alta"|"media"|"baja", "manufacturer_model": "alta"|"media"|"baja", "numero_serie": "alta"|"media"|"baja", "code": "alta"|"media"|"baja" },
  "legible": boolean,
  "notas": string
}`;

function buildImageBlocks(images) {
  return images.map((img) => ({
    type: 'image',
    source: { type: 'base64', media_type: img.media_type, data: img.data }
  }));
}

function parseModelJson(text) {
  const clean = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  return JSON.parse(clean);
}

function normalizarSerie(s) {
  if (!s) return null;
  const norm = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return norm || null;
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

async function resolverUbicacionId(nombre) {
  if (!nombre) return null;
  await pool.query('INSERT INTO ubicaciones (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING', [nombre]);
  const { rows } = await pool.query('SELECT id FROM ubicaciones WHERE nombre = $1', [nombre]);
  return rows[0]?.id || null;
}

router.post('/extraer-foto', async (req, res) => {
  const { images } = req.body;

  if (!Array.isArray(images) || images.length === 0 || images.length > MAX_IMAGES) {
    return res.status(400).json({ success: false, message: `Se requiere entre 1 y ${MAX_IMAGES} imágenes` });
  }

  for (const img of images) {
    if (!img || typeof img.data !== 'string' || typeof img.media_type !== 'string') {
      return res.status(400).json({ success: false, message: 'Cada imagen necesita data (base64) y media_type' });
    }
  }

  console.log(`[extraer-foto] ${new Date().toISOString()} - ${images.length} imagen(es) recibidas`);

  let data;
  try {
    const response = await fetch(ANTHROPIC_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 1024,
        messages: [{
          role: 'user',
          content: [...buildImageBlocks(images), { type: 'text', text: EXTRACTION_PROMPT }]
        }]
      })
    });

    if (!response.ok) {
      const errBody = await response.text();
      console.error('[extraer-foto] Error API Anthropic:', response.status, errBody.slice(0, 300));
      return res.status(502).json({ success: false, message: 'Error llamando al modelo de visión' });
    }

    data = await response.json();
    const textBlock = (data.content || []).find((block) => block.type === 'text');
    const extracted = parseModelJson(textBlock?.text || '');

    res.json({ success: true, data: extracted });
  } catch (error) {
    console.error('[extraer-foto] Error:', error.message);
    if (data) {
      console.error('[extraer-foto] Respuesta cruda del modelo:', JSON.stringify(data).slice(0, 1000));
    }
    res.status(500).json({ success: false, message: 'No se pudo procesar la imagen' });
  }
});

// --- Confirmar foto: crea o actualiza un equipo tras revisión humana ---
router.post('/confirmar-foto', async (req, res) => {
  const body = req.body;

  const nombre = body.nombre?.trim().toLowerCase();
  const tipo = body.tipo?.trim().toLowerCase() || 'general';
  const marca = body.marca?.trim() || null;
  const modelo = body.modelo?.trim() || null;
  const numeroSerie = body.numero_serie?.trim() || null;
  const code = body.code?.trim() || null;
  const ubicacionNombre = body.ubicacion?.trim().toUpperCase() || null;
  const frecuenciaDias = parseInt(body.frecuencia_dias) || 90;
  const calibracionExterna = typeof body.calibracion_externa === 'boolean' ? body.calibracion_externa : null;
  const proveedorCalibracion = body.proveedor_calibracion?.trim() || null;
  const origen = body.origen?.trim() || 'foto';
  const decision = body.decision || null; // null | 'crear_nuevo'

  if (!nombre) {
    return res.status(400).json({ success: false, message: 'nombre es obligatorio' });
  }

  const numeroSerieNorm = normalizarSerie(numeroSerie);

  try {
    // 1. Coincidencia exacta por code
    let existente = null;
    if (code) {
      const r = await pool.query('SELECT * FROM equipos WHERE code IS NOT NULL AND upper(code) = upper($1)', [code]);
      if (r.rows.length) existente = r.rows[0];
    }

    // 2. Coincidencia exacta por numero_serie_norm (si no hubo match por code)
    if (!existente && numeroSerieNorm) {
      const r = await pool.query('SELECT * FROM equipos WHERE numero_serie_norm = $1', [numeroSerieNorm]);
      if (r.rows.length) existente = r.rows[0];
    }

    if (existente) {
      const ubicacionId = ubicacionNombre ? await resolverUbicacionId(ubicacionNombre) : existente.ubicacion_id;
      const { rows } = await pool.query(
        `UPDATE equipos SET
           marca = COALESCE(marca, $1),
           modelo = COALESCE(modelo, $2),
           numero_serie = COALESCE(numero_serie, $3),
           numero_serie_norm = COALESCE(numero_serie_norm, $4),
           code = COALESCE(code, $5),
           tipo = COALESCE(tipo, $6),
           ubicacion_id = COALESCE(ubicacion_id, $7),
           calibracion_externa = COALESCE(calibracion_externa, $8),
           proveedor_calibracion = COALESCE(proveedor_calibracion, $9)
         WHERE id = $10
         RETURNING *`,
        [marca, modelo, numeroSerie, numeroSerieNorm, code, tipo, ubicacionId, calibracionExterna, proveedorCalibracion, existente.id]
      );
      return res.json({ success: true, estado: 'existe', equipo: rows[0] });
    }

    // 3. Similar por numero_serie (distancia de edición), salvo que ya se confirmó que es nuevo
    if (numeroSerieNorm && decision !== 'crear_nuevo') {
      const params = marca ? [marca] : [];
      const query = marca
        ? 'SELECT * FROM equipos WHERE numero_serie_norm IS NOT NULL AND marca = $1'
        : 'SELECT * FROM equipos WHERE numero_serie_norm IS NOT NULL';
      const { rows: candidatos } = await pool.query(query, params);
      const similares = candidatos.filter((c) => levenshtein(c.numero_serie_norm, numeroSerieNorm) <= 2);
      if (similares.length) {
        return res.json({ success: true, estado: 'similar', candidatos: similares });
      }
    }

    // 4. Nuevo equipo (equipos + calibracion inicial en una sola transacción)
    const ubicacionId = await resolverUbicacionId(ubicacionNombre);
    const client = await pool.connect();
    let nuevoEquipo;
    try {
      await client.query('BEGIN');
      const { rows: nuevoRows } = await client.query(
        `INSERT INTO equipos (nombre, tipo, numero_serie, numero_serie_norm, code, marca, modelo, ubicacion_id, calibracion_externa, proveedor_calibracion, origen)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING *`,
        [nombre, tipo, numeroSerie, numeroSerieNorm, code, marca, modelo, ubicacionId, calibracionExterna, proveedorCalibracion, origen]
      );
      nuevoEquipo = nuevoRows[0];
      await client.query(
        `INSERT INTO calibraciones (equipo_id, fecha_ultima, frecuencia_dias, proxima_calibracion)
         VALUES ($1, CURRENT_DATE, $2, CURRENT_DATE + $3 * INTERVAL '1 day')`,
        [nuevoEquipo.id, frecuenciaDias, frecuenciaDias]
      );
      await client.query('COMMIT');
    } catch (txError) {
      await client.query('ROLLBACK');
      throw txError;
    } finally {
      client.release();
    }

    res.json({ success: true, estado: 'nuevo', equipo: nuevoEquipo });
  } catch (error) {
    console.error('[confirmar-foto] Error:', error.message);
    res.status(500).json({ success: false, message: 'No se pudo guardar el equipo' });
  }
});

module.exports = router;
