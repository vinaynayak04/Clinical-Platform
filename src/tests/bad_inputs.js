import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'node:assert/strict';
import { openDb } from '../db.js';
import { runPipeline } from '../pipeline.js';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dumroo-bad-'));
const dataDir = path.join(tmpRoot, 'csv');
const dbPath = path.join(tmpRoot, 'test.sqlite');
fs.mkdirSync(dataDir, { recursive: true });

fs.writeFileSync(
  path.join(dataDir, 'patients.csv'),
  'Id,BIRTHDATE,GENDER,RACE,ETHNICITY\np-1,1980-01-01,F,white,nonhispanic\n'
);
fs.writeFileSync(
  path.join(dataDir, 'conditions.csv'),
  'PATIENT,CODE,DESCRIPTION,START,STOP\ndoes-not-exist,44054006,Diabetes,2020-01-01,\n'
);
fs.writeFileSync(
  path.join(dataDir, 'medications.csv'),
  'PATIENT,CODE,DESCRIPTION,START,STOP\np-1,860975,Metformin hydrochloride,2099-02-30,\n'
);
fs.writeFileSync(
  path.join(dataDir, 'observations.csv'),
  'PATIENT,CODE,VALUE,UNITS,DATE\np-1,4548-4,65,mmol/mol,2023-05-01\n'
);

const db = openDb(dbPath);
const { metrics } = await runPipeline(db, dataDir, { salt: 'test-salt', shiftDays: 0 });

assert.ok(metrics.observations_unit_rejected >= 1, 'Expected wrong HbA1c unit to be rejected');
assert.ok(metrics.invalid_date_rejected >= 1, 'Expected 2099-02-30 to be rejected');
assert.ok(metrics.orphan_records_rejected >= 1, 'Expected unknown patient to be rejected');

const rejected = db.prepare('SELECT reason FROM rejected_records').all().map((r) => r.reason);
for (const expectedReason of ['invalid_value_or_unit', 'invalid_start_date', 'unknown_patient']) {
  assert.ok(rejected.includes(expectedReason), `Missing rejected_records reason: ${expectedReason}`);
}

// API small-cell suppression check (requires exporting createApp from src/server.js)
const { createApp } = await import('../server.js');
const app = createApp(db);
const server = app.listen(0);
const { port } = server.address();

try {
  const res = await fetch(`http://127.0.0.1:${port}/api/counts/lab?code=4548-4&gt=99`);
  const body = await res.json();
  assert.equal(res.status, 403);
  assert.equal(body.error, 'SMALL_CELL_SUPPRESSED');
} finally {
  server.close();
  db.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log('PASS: all bad_inputs checks succeeded');