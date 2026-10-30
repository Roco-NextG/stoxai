const express = require('express');
const router = express.Router();
const pool = require('../db');

function handleError(res, error) {
  console.error(error);
  res.status(500).json({ success: false, message: error.message });
}

const NOTICIA_FIELDS = [
  'tipo', 'subtipo_cumpleanos', 'titulo', 'autor', 'categoria',
  'imagen_portada', 'contenido_html', 'resumen', 'estado',
  'fecha_creacion', 'dias_anclado', 'fecha_ancla_expira', 'anclado',
  'persona_cumpleanos'
];

// ----- Noticias -----
router.get('/', async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT *, (fecha_ancla_expira IS NOT NULL AND fecha_ancla_expira > NOW()) AS anclado_vigente
      FROM noticias
      WHERE estado = 'publicado'
      ORDER BY anclado_vigente DESC, fecha_creacion DESC
    `);
    const noticias = rows.map(({ anclado_vigente, ...rest }) => ({ ...rest, anclado: anclado_vigente }));
    res.json(noticias);
  } catch (error) { handleError(res, error); }
});

router.get('/borradores', async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT * FROM noticias WHERE estado = 'borrador' ORDER BY fecha_creacion DESC"
    );
    res.json(rows);
  } catch (error) { handleError(res, error); }
});

router.post('/', async (req, res) => {
  try {
    const id = req.body.id || (Date.now() + Math.floor(Math.random() * 1000));
    const {
      tipo, subtipo_cumpleanos, titulo, autor, categoria, imagen_portada,
      contenido_html, resumen, estado, fecha_creacion, dias_anclado,
      fecha_ancla_expira, anclado, persona_cumpleanos
    } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO noticias (
         id, tipo, subtipo_cumpleanos, titulo, autor, categoria, imagen_portada,
         contenido_html, resumen, estado, fecha_creacion, dias_anclado,
         fecha_ancla_expira, anclado, persona_cumpleanos
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,COALESCE($11, NOW()),$12,$13,$14,$15)
       RETURNING *`,
      [
        id, tipo || 'manual', subtipo_cumpleanos || null, titulo, autor || null,
        categoria || null, imagen_portada || null, contenido_html || null,
        resumen || null, estado || 'publicado', fecha_creacion || null,
        dias_anclado || 0, fecha_ancla_expira || null, anclado || false,
        persona_cumpleanos || null
      ]
    );
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

router.put('/:id', async (req, res) => {
  try {
    const updates = [];
    const values = [];
    let i = 1;
    for (const field of NOTICIA_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) {
        updates.push(`${field} = $${i}`);
        values.push(req.body[field]);
        i++;
      }
    }
    if (!updates.length) return res.status(400).json({ success: false, message: 'Nada que actualizar' });
    values.push(req.params.id);
    const { rows } = await pool.query(
      `UPDATE noticias SET ${updates.join(', ')} WHERE id = $${i} RETURNING *`,
      values
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Noticia no encontrada' });
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

router.delete('/:id', async (req, res) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM noticias WHERE id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ success: false, message: 'Noticia no encontrada' });
    res.json({ success: true, message: 'Noticia eliminada' });
  } catch (error) { handleError(res, error); }
});

// ----- Personas cumpleaños -----
router.get('/personas', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM noticias_personas_cumpleanos ORDER BY mes ASC, dia ASC, id ASC');
    res.json(rows);
  } catch (error) { handleError(res, error); }
});

router.post('/personas', async (req, res) => {
  try {
    const { nombre, dia, mes } = req.body;
    const { rows } = await pool.query(
      'INSERT INTO noticias_personas_cumpleanos (nombre, dia, mes) VALUES ($1, $2, $3) RETURNING *',
      [nombre, dia, mes]
    );
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

router.put('/personas/:id', async (req, res) => {
  try {
    const { nombre, dia, mes } = req.body;
    const { rows } = await pool.query(
      'UPDATE noticias_personas_cumpleanos SET nombre = COALESCE($1, nombre), dia = COALESCE($2, dia), mes = COALESCE($3, mes) WHERE id = $4 RETURNING *',
      [nombre, dia, mes, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Persona no encontrada' });
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

router.delete('/personas/:id', async (req, res) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM noticias_personas_cumpleanos WHERE id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ success: false, message: 'Persona no encontrada' });
    res.json({ success: true, message: 'Persona eliminada' });
  } catch (error) { handleError(res, error); }
});

// ----- Configuración -----
router.get('/config', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT clave, valor FROM noticias_config');
    const config = {};
    rows.forEach((row) => { config[row.clave] = row.valor; });
    res.json(config);
  } catch (error) { handleError(res, error); }
});

router.post('/config', async (req, res) => {
  try {
    const { clave, valor } = req.body;
    if (!clave) return res.status(400).json({ success: false, message: 'clave es obligatoria' });
    const { rows } = await pool.query(
      `INSERT INTO noticias_config (clave, valor, actualizado_en)
       VALUES ($1, $2, NOW())
       ON CONFLICT (clave) DO UPDATE SET valor = $2, actualizado_en = NOW()
       RETURNING *`,
      [clave, JSON.stringify(valor)]
    );
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

module.exports = router;
