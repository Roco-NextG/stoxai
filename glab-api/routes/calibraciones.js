const express = require('express');
const router = express.Router();
const pool = require('../db');

function handleError(res, error) {
  console.error(error);
  res.status(500).json({ success: false, message: error.message });
}

router.get('/galgas', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM calibraciones_galgas ORDER BY creado_en DESC, id DESC');
    res.json(rows);
  } catch (error) { handleError(res, error); }
});

router.post('/galgas', async (req, res) => {
  try {
    const {
      nombre, tipo_brazo, tipo_conexion, longitud_cm,
      offset_quantum, offset_beckhoff, filas,
      kfactor_quantum, kfactor_beckhoff, fecha
    } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO calibraciones_galgas
         (nombre, tipo_brazo, tipo_conexion, longitud_cm, filas, offset_quantum, offset_beckhoff, kfactor_quantum, kfactor_beckhoff, fecha)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        nombre, tipo_brazo || null, tipo_conexion || null, longitud_cm || null,
        JSON.stringify(filas || []), offset_quantum || null, offset_beckhoff || null,
        kfactor_quantum || null, kfactor_beckhoff || null, fecha || null
      ]
    );
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

router.put('/galgas/:id', async (req, res) => {
  try {
    const {
      nombre, tipo_brazo, tipo_conexion, longitud_cm,
      offset_quantum, offset_beckhoff, filas,
      kfactor_quantum, kfactor_beckhoff, fecha
    } = req.body;
    const { rows } = await pool.query(
      `UPDATE calibraciones_galgas SET
         nombre = COALESCE($1, nombre),
         tipo_brazo = $2,
         tipo_conexion = $3,
         longitud_cm = $4,
         filas = $5,
         offset_quantum = $6,
         offset_beckhoff = $7,
         kfactor_quantum = $8,
         kfactor_beckhoff = $9,
         fecha = $10
       WHERE id = $11 RETURNING *`,
      [
        nombre, tipo_brazo || null, tipo_conexion || null, longitud_cm || null,
        JSON.stringify(filas || []), offset_quantum || null, offset_beckhoff || null,
        kfactor_quantum || null, kfactor_beckhoff || null, fecha || null, req.params.id
      ]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Calibración no encontrada' });
    res.json({ success: true, ...rows[0] });
  } catch (error) { handleError(res, error); }
});

router.delete('/galgas/:id', async (req, res) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM calibraciones_galgas WHERE id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ success: false, message: 'Calibración no encontrada' });
    res.json({ success: true, message: 'Calibración eliminada' });
  } catch (error) { handleError(res, error); }
});

module.exports = router;
