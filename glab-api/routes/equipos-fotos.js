const express = require('express');
const router = express.Router();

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

module.exports = router;
