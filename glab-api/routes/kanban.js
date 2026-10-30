const express = require('express');
const router = express.Router();
const pool = require('../db');

function handleError(res, error) {
  console.error(error);
  res.status(500).json({ success: false, message: error.message });
}

// ----- Columnas -----
router.get('/columnas', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM kanban_columnas ORDER BY orden ASC, id ASC');
    res.json(rows);
  } catch (error) { handleError(res, error); }
});

router.post('/columnas', async (req, res) => {
  try {
    const { titulo, color, orden } = req.body;
    const { rows } = await pool.query(
      'INSERT INTO kanban_columnas (titulo, color, orden) VALUES ($1, $2, $3) RETURNING *',
      [titulo, color || '#006ee1', orden || 0]
    );
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

router.put('/columnas/:id', async (req, res) => {
  try {
    const { titulo, color } = req.body;
    const { rows } = await pool.query(
      'UPDATE kanban_columnas SET titulo = COALESCE($1, titulo), color = COALESCE($2, color) WHERE id = $3 RETURNING *',
      [titulo, color, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Columna no encontrada' });
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

router.delete('/columnas/:id', async (req, res) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM kanban_columnas WHERE id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ success: false, message: 'Columna no encontrada' });
    res.json({ success: true, message: 'Columna eliminada' });
  } catch (error) { handleError(res, error); }
});

// ----- Tarjetas -----
router.get('/tarjetas', async (req, res) => {
  try {
    const { columna_id } = req.query;
    const baseQuery = `
      SELECT t.*, COALESCE(array_agg(te.etiqueta_id) FILTER (WHERE te.etiqueta_id IS NOT NULL), '{}') AS etiquetas
      FROM kanban_tarjetas t
      LEFT JOIN kanban_tarjeta_etiquetas te ON te.tarjeta_id = t.id
    `;
    let rows;
    if (columna_id) {
      ({ rows } = await pool.query(
        baseQuery + ' WHERE t.columna_id = $1 GROUP BY t.id ORDER BY t.orden ASC, t.id ASC',
        [columna_id]
      ));
    } else {
      ({ rows } = await pool.query(baseQuery + ' GROUP BY t.id ORDER BY t.orden ASC, t.id ASC'));
    }
    res.json(rows);
  } catch (error) { handleError(res, error); }
});

router.post('/tarjetas', async (req, res) => {
  try {
    const { columna_id, titulo, responsable, fecha_inicio, tipo_producto, descripcion, banco_id } = req.body;
    const { rows: countRows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM kanban_tarjetas WHERE columna_id = $1',
      [columna_id]
    );
    const orden = countRows[0].n;
    const { rows } = await pool.query(
      `INSERT INTO kanban_tarjetas (columna_id, titulo, responsable, fecha_inicio, tipo_producto, descripcion, banco_id, orden)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [columna_id, titulo, responsable || null, fecha_inicio || null, tipo_producto || null, descripcion || null, banco_id || null, orden]
    );
    res.json({ success: true, ...rows[0], etiquetas: [] });
  } catch (error) { handleError(res, error); }
});

router.put('/tarjetas/:id', async (req, res) => {
  try {
    const { columna_id, titulo, responsable, fecha_inicio, tipo_producto, descripcion, banco_id } = req.body;
    const { rows } = await pool.query(
      `UPDATE kanban_tarjetas SET
         columna_id = COALESCE($1, columna_id),
         titulo = COALESCE($2, titulo),
         responsable = $3,
         fecha_inicio = $4,
         tipo_producto = $5,
         descripcion = $6,
         banco_id = $7
       WHERE id = $8 RETURNING *`,
      [columna_id, titulo, responsable || null, fecha_inicio || null, tipo_producto || null, descripcion || null, banco_id || null, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Tarjeta no encontrada' });
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

router.delete('/tarjetas/:id', async (req, res) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM kanban_tarjetas WHERE id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ success: false, message: 'Tarjeta no encontrada' });
    res.json({ success: true, message: 'Tarjeta eliminada' });
  } catch (error) { handleError(res, error); }
});

router.post('/tarjetas/:id/mover', async (req, res) => {
  try {
    const { columna_id, orden } = req.body;
    const { rows } = await pool.query(
      'UPDATE kanban_tarjetas SET columna_id = $1, orden = $2 WHERE id = $3 RETURNING *',
      [columna_id, orden, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Tarjeta no encontrada' });
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

// ----- Etiquetas -----
router.get('/etiquetas', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM kanban_etiquetas ORDER BY id ASC');
    res.json(rows);
  } catch (error) { handleError(res, error); }
});

router.post('/etiquetas', async (req, res) => {
  try {
    const { nombre, color } = req.body;
    const { rows } = await pool.query(
      'INSERT INTO kanban_etiquetas (nombre, color) VALUES ($1, $2) RETURNING *',
      [nombre, color || '#006ee1']
    );
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

router.delete('/etiquetas/:id', async (req, res) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM kanban_etiquetas WHERE id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ success: false, message: 'Etiqueta no encontrada' });
    res.json({ success: true, message: 'Etiqueta eliminada' });
  } catch (error) { handleError(res, error); }
});

// ----- Vinculo tarjeta <-> etiqueta -----
router.post('/tarjetas/:id/etiquetas', async (req, res) => {
  try {
    const { etiqueta_id } = req.body;
    await pool.query(
      'INSERT INTO kanban_tarjeta_etiquetas (tarjeta_id, etiqueta_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [req.params.id, etiqueta_id]
    );
    res.json({ success: true });
  } catch (error) { handleError(res, error); }
});

router.delete('/tarjetas/:id/etiquetas/:etiqueta_id', async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM kanban_tarjeta_etiquetas WHERE tarjeta_id = $1 AND etiqueta_id = $2',
      [req.params.id, req.params.etiqueta_id]
    );
    res.json({ success: true });
  } catch (error) { handleError(res, error); }
});

module.exports = router;
