// Tests for routes/beckhoff.js (Swing Door Test Bench Analyzer).
//
// Runs the real Express app on an ephemeral port and the real Python
// analysis engine (spawned exactly like in production) against small
// fixture CSVs. Requires the venv at glab-api/beckhoff/venv to exist
// with the packages from beckhoff/requirements.txt installed
// (see beckhoff/README section), or BECKHOFF_PYTHON_BIN pointing at an
// interpreter that has them.
//
// Run with:  node --test tests/

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = require('../index');

const FIXTURES = path.join(__dirname, '..', 'beckhoff', 'tests', 'fixtures');

let server;
let base;

test.before(() => {
  server = app.listen(0);
  base = `http://localhost:${server.address().port}/api/beckhoff`;
});

test.after(() => {
  server.close();
});

function fileForm(fixtureName, fields) {
  const form = new FormData();
  const buf = fs.readFileSync(path.join(FIXTURES, fixtureName));
  form.append('file', new Blob([buf]), fixtureName);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return form;
}

test('analyze: valid file + fields returns meta, key_summary, 4 charts, no warning', async () => {
  const form = fileForm('sample_log.csv', { test_name: 'Reverses test', product_name: 'GC 350' });
  const res = await fetch(`${base}/analyze`, { method: 'POST', body: form });
  const data = await res.json();

  assert.equal(res.status, 200);
  assert.equal(data.success, true);
  assert.equal(data.meta.rows, 250);
  assert.equal(data.meta.cycles_recorded, 5);
  assert.equal(data.raw_counts_warning, false);
  assert.ok(data.energy_final_wh > 0);
  assert.deepEqual(
    Object.keys(data.charts).sort(),
    ['motor_voltage_current', 'position_speed_acceleration', 'position_torque', 'temperatures']
  );
  assert.ok(data.job_id);
});

test('analyze: missing test_name/product_name is rejected with 400', async () => {
  const form = fileForm('sample_log.csv', { test_name: '', product_name: '' });
  const res = await fetch(`${base}/analyze`, { method: 'POST', body: form });
  const data = await res.json();

  assert.equal(res.status, 400);
  assert.equal(data.success, false);
});

test('analyze: file without the expected columns is rejected with a friendly message', async () => {
  const form = fileForm('bad_columns.csv', { test_name: 't', product_name: 'p' });
  const res = await fetch(`${base}/analyze`, { method: 'POST', body: form });
  const data = await res.json();

  assert.equal(res.status, 400);
  assert.equal(data.success, false);
  assert.match(data.message, /columnas esperadas/i);
});

test('analyze: wrong extension is rejected before touching the analyzer', async () => {
  const form = new FormData();
  form.append('file', new Blob([Buffer.from('not a csv')]), 'log.txt');
  form.append('test_name', 't');
  form.append('product_name', 'p');
  const res = await fetch(`${base}/analyze`, { method: 'POST', body: form });
  const data = await res.json();

  assert.equal(res.status, 400);
  assert.match(data.message, /CSV/);
});

test('analyze: raw-counts torque triggers the non-blocking warning', async () => {
  const form = fileForm('sample_log_raw_counts.csv', { test_name: 'Reverses test', product_name: 'GC 350' });
  const res = await fetch(`${base}/analyze`, { method: 'POST', body: form });
  const data = await res.json();

  assert.equal(res.status, 200);
  assert.equal(data.success, true);
  assert.equal(data.raw_counts_warning, true);
  assert.equal(data.meta.torque_converted_to_Nm, false);
});

test('downloads: report/detail/chart/all are served from the cached job', async () => {
  const form = fileForm('sample_log.csv', { test_name: 'Reverses test', product_name: 'GC 350' });
  const analyzeRes = await fetch(`${base}/analyze`, { method: 'POST', body: form });
  const { job_id: jobId } = await analyzeRes.json();

  const report = await fetch(`${base}/download/${jobId}/report`);
  assert.equal(report.status, 200);
  assert.match(report.headers.get('content-disposition'), /GC_350_Reverses_test_report\.xlsx/);

  const detail = await fetch(`${base}/download/${jobId}/detail`);
  assert.equal(detail.status, 200);

  const chart = await fetch(`${base}/download/${jobId}/chart/position_torque`);
  assert.equal(chart.status, 200);
  assert.match(chart.headers.get('content-disposition'), /position_torque\.png/);

  const badChart = await fetch(`${base}/download/${jobId}/chart/not_a_real_chart`);
  assert.equal(badChart.status, 400);

  const all = await fetch(`${base}/download/${jobId}/all`);
  assert.equal(all.status, 200);
  assert.equal(all.headers.get('content-type'), 'application/zip');
  const zipBuf = Buffer.from(await all.arrayBuffer());
  assert.ok(zipBuf.length > 1000);
});

test('downloads: unknown/expired job id returns a friendly 404', async () => {
  const res = await fetch(`${base}/download/does-not-exist/report`);
  assert.equal(res.status, 404);
  const data = await res.json();
  assert.equal(data.success, false);
});
