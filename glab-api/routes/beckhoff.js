// Swing Door Test Bench Analyzer (Beckhoff log analyzer) — Digital Tool.
//
// Unlike every other route in this API, this one is mounted WITHOUT the
// x-api-key check (see index.js) and the frontend calls it directly on this
// server's public URL, bypassing the Netlify Functions proxy entirely.
// Reason: Netlify Functions run on a Lambda-style runtime with a ~6MB request
// body limit, and the logs analyzed here are ~50MB CSVs. This route never
// touches Postgres and only runs a read-only analysis on a file the caller
// uploaded, so the usual API key (which guards Kanban/Equipos/Calibraciones
// writes) isn't needed here.
//
// Flow: upload CSV -> spawn the Python analysis engine once -> cache its
// outputs (2 Excel files + 4 PNG charts) on disk under a jobId -> every
// download/view afterwards is served straight from that cache, never
// re-analyzed.

const express = require('express');
const multer = require('multer');
const { ZipArchive } = require('archiver');
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const router = express.Router();

const BECKHOFF_DIR = __dirname.replace(/routes$/, 'beckhoff');
const SERVICE_SCRIPT = path.join(BECKHOFF_DIR, 'beckhoff_service.py');
const VENV_PYTHON = path.join(BECKHOFF_DIR, 'venv', 'bin', 'python3');
const PYTHON_BIN = process.env.BECKHOFF_PYTHON_BIN
  || (fs.existsSync(VENV_PYTHON) ? VENV_PYTHON : 'python3');

const JOBS_ROOT = path.join(os.tmpdir(), 'beckhoff-jobs');
const UPLOADS_DIR = path.join(os.tmpdir(), 'beckhoff-uploads');
fs.mkdirSync(JOBS_ROOT, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const MAX_UPLOAD_BYTES = 80 * 1024 * 1024; // 80MB (real logs are ~50MB)
const JOB_TTL_MS = 60 * 60 * 1000; // 1 hour
const CHART_NAMES = ['position_torque', 'temperatures', 'position_speed_acceleration', 'motor_voltage_current'];
const CHART_TITLES = {
  position_torque: 'Position & torque',
  temperatures: 'Motor & DCU temperatures',
  position_speed_acceleration: 'Position, speed & acceleration',
  motor_voltage_current: 'Motor voltage & current',
};

// jobId -> { dir, productName, testName, fileName, createdAt, timeout }
const jobs = new Map();

const DIACRITICS_RE = new RegExp('[̀-ͯ]', 'g');

function safeName(s) {
  const base = (s || '')
    .normalize('NFKD').replace(DIACRITICS_RE, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (base || 'archivo').slice(0, 60);
}

function cleanupJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return;
  clearTimeout(job.timeout);
  jobs.delete(jobId);
  fsp.rm(job.dir, { recursive: true, force: true }).catch(() => {});
}

function registerJob(jobId, dir, productName, testName, fileName) {
  const timeout = setTimeout(() => cleanupJob(jobId), JOB_TTL_MS).unref();
  jobs.set(jobId, { dir, productName, testName, fileName, createdAt: Date.now(), timeout });
}

// Orphaned job folders left behind by a previous process restart (PM2 reload,
// crash) have no in-memory entry to clean them up — sweep those on boot.
function sweepOrphans() {
  fs.readdir(JOBS_ROOT, (err, entries) => {
    if (err) return;
    const cutoff = Date.now() - JOB_TTL_MS;
    entries.forEach((name) => {
      if (jobs.has(name)) return;
      const dir = path.join(JOBS_ROOT, name);
      fs.stat(dir, (statErr, st) => {
        if (statErr) return;
        if (st.mtimeMs < cutoff) fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      });
    });
  });
}
sweepOrphans();

// --- Upload handling ------------------------------------------------- //

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS_DIR,
    filename: (req, file, cb) => cb(null, `${crypto.randomUUID()}.csv`),
  }),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    if (path.extname(file.originalname || '').toLowerCase() !== '.csv') {
      return cb(new Error('INVALID_EXTENSION'));
    }
    cb(null, true);
  },
});

const REQUIRED_HEADER_COLS = ['TestTime', 'Torque'];

// Friendly pre-check mirroring the analyzer's own header-shift tolerance
// (header can be on line 1 or line 2), so obviously-wrong files fail fast
// without spawning Python.
function hasExpectedColumns(filePath) {
  const buf = Buffer.alloc(8192);
  const fd = fs.openSync(filePath, 'r');
  let bytesRead = 0;
  try {
    bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  const text = buf.slice(0, bytesRead).toString('utf8');
  const lines = text.split(/\r?\n/).slice(0, 2);
  return lines.some((line) => {
    const cols = line.split(';').map((c) => c.trim());
    return REQUIRED_HEADER_COLS.every((c) => cols.includes(c));
  });
}

router.post('/analyze', (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      if (err.message === 'INVALID_EXTENSION') {
        return res.status(400).json({ success: false, message: 'El archivo debe ser un CSV (.csv).' });
      }
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ success: false, message: 'El archivo supera el tamaño máximo permitido (80MB).' });
      }
      console.error('[beckhoff/analyze] upload error:', err.message);
      return res.status(400).json({ success: false, message: 'No se pudo recibir el archivo.' });
    }

    const cleanupUpload = () => {
      if (req.file) fs.unlink(req.file.path, () => {});
    };

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Selecciona un archivo CSV.' });
    }

    const testName = (req.body.test_name || '').trim().slice(0, 150);
    const productName = (req.body.product_name || '').trim().slice(0, 150);
    if (!testName || !productName) {
      cleanupUpload();
      return res.status(400).json({ success: false, message: 'Test name y Product name son obligatorios.' });
    }

    if (req.file.size === 0) {
      cleanupUpload();
      return res.status(400).json({ success: false, message: 'El archivo está vacío.' });
    }

    let columnsOk;
    try {
      columnsOk = hasExpectedColumns(req.file.path);
    } catch (checkErr) {
      console.error('[beckhoff/analyze] header check error:', checkErr.message);
      columnsOk = true; // let the analyzer itself be the final judge
    }
    if (!columnsOk) {
      cleanupUpload();
      return res.status(400).json({
        success: false,
        message: 'El archivo no tiene las columnas esperadas (TestTime, Torque). Verifica que sea un log de Beckhoff válido.',
      });
    }

    const jobId = crypto.randomUUID();
    const jobDir = path.join(JOBS_ROOT, jobId);
    const csvPath = path.join(jobDir, 'source.csv');

    fs.mkdir(jobDir, { recursive: true }, (mkdirErr) => {
      if (mkdirErr) {
        cleanupUpload();
        console.error('[beckhoff/analyze] mkdir error:', mkdirErr.message);
        return res.status(500).json({ success: false, message: 'No se pudo procesar el archivo.' });
      }

      fs.rename(req.file.path, csvPath, (renameErr) => {
        if (renameErr) {
          cleanupUpload();
          console.error('[beckhoff/analyze] rename error:', renameErr.message);
          return res.status(500).json({ success: false, message: 'No se pudo procesar el archivo.' });
        }

        const args = [
          SERVICE_SCRIPT, csvPath,
          '--test-name', testName,
          '--product-name', productName,
          '--out-dir', jobDir,
        ];
        const proc = spawn(PYTHON_BIN, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        proc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

        proc.on('error', (spawnErr) => {
          console.error('[beckhoff/analyze] spawn error:', spawnErr.message);
          fsp.rm(jobDir, { recursive: true, force: true }).catch(() => {});
          res.status(500).json({ success: false, message: 'No se pudo ejecutar el análisis en el servidor.' });
        });

        proc.on('close', async (code) => {
          const resultPath = path.join(jobDir, 'result.json');
          let result = null;
          try {
            result = JSON.parse(await fsp.readFile(resultPath, 'utf8'));
          } catch (readErr) {
            // no result.json at all: fall through to the generic error below
          }

          if (code !== 0 || !result || result.error) {
            console.error(`[beckhoff/analyze] analysis failed (exit ${code}):`, stderr.slice(-2000));
            await fsp.rm(jobDir, { recursive: true, force: true }).catch(() => {});
            const friendly = (result && result.error === 'internal analysis error')
              ? 'No se pudo analizar el archivo. Verifica que sea un log válido de Beckhoff.'
              : (result && result.error) || 'No se pudo analizar el archivo.';
            return res.status(422).json({ success: false, message: friendly });
          }

          try {
            const charts = {};
            for (const name of CHART_NAMES) {
              const pngPath = path.join(jobDir, `${name}.png`);
              if (fs.existsSync(pngPath)) {
                charts[name] = (await fsp.readFile(pngPath)).toString('base64');
              }
            }

            registerJob(jobId, jobDir, productName, testName, req.file.originalname || 'log.csv');

            res.json({
              success: true,
              job_id: jobId,
              product_name: productName,
              test_name: testName,
              file_name: req.file.originalname || 'log.csv',
              analyzed_at: new Date().toISOString(),
              meta: result.meta,
              key_summary: result.key_summary,
              energy_final_wh: result.energy_final_wh,
              raw_counts_warning: result.raw_counts_warning,
              charts,
              chart_titles: CHART_TITLES,
            });
          } catch (finalErr) {
            console.error('[beckhoff/analyze] response build error:', finalErr.message);
            await fsp.rm(jobDir, { recursive: true, force: true }).catch(() => {});
            res.status(500).json({ success: false, message: 'No se pudo preparar el resultado del análisis.' });
          }
        });
      });
    });
  });
});

// --- Downloads (served from the cached job, never re-analyzed) ------- //

function requireJob(req, res) {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    res.status(404).json({ success: false, message: 'El análisis ya no está disponible (expira tras 1 hora). Vuelve a subir el archivo.' });
    return null;
  }
  return job;
}

router.get('/download/:jobId/report', (req, res) => {
  const job = requireJob(req, res);
  if (!job) return;
  res.download(path.join(job.dir, 'report.xlsx'), `${safeName(job.productName)}_${safeName(job.testName)}_report.xlsx`);
});

router.get('/download/:jobId/detail', (req, res) => {
  const job = requireJob(req, res);
  if (!job) return;
  res.download(path.join(job.dir, 'detail.xlsx'), `${safeName(job.productName)}_${safeName(job.testName)}_detail.xlsx`);
});

router.get('/download/:jobId/chart/:name', (req, res) => {
  const job = requireJob(req, res);
  if (!job) return;
  const { name } = req.params;
  if (!CHART_NAMES.includes(name)) {
    return res.status(400).json({ success: false, message: 'Gráfica desconocida.' });
  }
  const pngPath = path.join(job.dir, `${name}.png`);
  if (!fs.existsSync(pngPath)) {
    return res.status(404).json({ success: false, message: 'Esta gráfica no está disponible para este análisis.' });
  }
  res.download(pngPath, `${safeName(job.productName)}_${safeName(job.testName)}_${name}.png`);
});

router.get('/download/:jobId/all', (req, res) => {
  const job = requireJob(req, res);
  if (!job) return;

  const base = `${safeName(job.productName)}_${safeName(job.testName)}`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${base}_all.zip"`);

  const archive = new ZipArchive({ zlib: { level: 9 } });
  archive.on('error', (archiveErr) => {
    console.error('[beckhoff/download/all] archive error:', archiveErr.message);
    if (!res.headersSent) res.status(500).end();
    else res.end();
  });
  archive.pipe(res);

  if (fs.existsSync(path.join(job.dir, 'report.xlsx'))) {
    archive.file(path.join(job.dir, 'report.xlsx'), { name: `${base}_report.xlsx` });
  }
  if (fs.existsSync(path.join(job.dir, 'detail.xlsx'))) {
    archive.file(path.join(job.dir, 'detail.xlsx'), { name: `${base}_detail.xlsx` });
  }
  for (const name of CHART_NAMES) {
    const pngPath = path.join(job.dir, `${name}.png`);
    if (fs.existsSync(pngPath)) archive.file(pngPath, { name: `${base}_${name}.png` });
  }
  archive.finalize();
});

module.exports = router;
