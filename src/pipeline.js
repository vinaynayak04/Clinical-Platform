import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { parse } from 'csv-parse';

function toCalendarDate(input) {
  if (!input) return null;
  const s = String(input).trim();
  const match = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) return null;
  const d = new Date(`${match[1]}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  // Reject rollovers like 2026-02-30
  return d.toISOString().slice(0, 10) === match[1] ? match[1] : null;
}

function normalizeDrug(desc = '') {
  const lower = desc.toLowerCase();
  if (lower.includes('metformin')) return 'metformin';
  return lower.split(' ')[0] || 'unknown';
}

function normalizeUnit(unit = '', code = '') {
  const u = unit.trim();
  if (code === '4548-4') {
    if (u === '%' || u.toLowerCase() === 'percent') return '%';
    return null; // Reject wrong HbA1c units (e.g., mmol/mol)
  }
  return u || null;
}

function hashRow(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 16);
}

export function makePseudoId(rawId, salt) {
  return 'P_' + crypto.createHmac('sha256', salt).update(String(rawId)).digest('hex').slice(0, 16);
}

function yearsBetween(birthDate, refDate) {
  const b = new Date(`${birthDate}T00:00:00Z`);
  const r = new Date(`${refDate}T00:00:00Z`);
  let age = r.getUTCFullYear() - b.getUTCFullYear();
  const m = r.getUTCMonth() - b.getUTCMonth();
  if (m < 0 || (m === 0 && r.getUTCDate() < b.getUTCDate())) age--;
  return age;
}

async function streamCsv(filePath, onRow) {
  const parser = fs.createReadStream(filePath).pipe(
    parse({ columns: true, relax_column_count: true, skip_empty_lines: true })
  );
  for await (const row of parser) {
    onRow(row);
  }
}

export async function runPipeline(db, dataDir, { salt, shiftDays = 0 }) {
  const metrics = {
    patients_loaded: 0,
    patients_rejected: 0,
    conditions_dedup_skipped: 0,
    medications_dedup_skipped: 0,
    observations_unit_rejected: 0,
    orphan_records_rejected: 0,
    invalid_date_rejected: 0,
  };

  const knownPatients = new Set();
  const patientBirthDates = new Map();
  const patientOffsets = new Map();

  const rejectStmt = db.prepare(
    'INSERT INTO rejected_records (source_file, reason, raw_excerpt) VALUES (?, ?, ?)'
  );
  const reject = (file, reason, row) => {
    rejectStmt.run(file, reason, JSON.stringify(row).slice(0, 300));
  };

  const getOffset = (pseudoId) => {
    if (!shiftDays) return 0;
    if (!patientOffsets.has(pseudoId)) {
      const h = crypto.createHash('sha256').update(`${salt}:${pseudoId}`).digest();
      const range = shiftDays * 2 + 1;
      patientOffsets.set(pseudoId, (h.readUInt32BE(0) % range) - shiftDays);
    }
    return patientOffsets.get(pseudoId);
  };

  const applyShift = (isoDate, offsetDays) => {
    if (!isoDate || !offsetDays) return isoDate;
    const d = new Date(`${isoDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + offsetDays);
    return d.toISOString().slice(0, 10);
  };

  // 1. Patients
  const insertPatient = db.prepare(
    'INSERT OR IGNORE INTO patients (pseudo_id, birth_date, gender, race, ethnicity) VALUES (?, ?, ?, ?, ?)'
  );
  await streamCsv(path.join(dataDir, 'patients.csv'), (row) => {
    const rawId = row.Id || row.ID;
    const birth = toCalendarDate(row.BIRTHDATE);
    if (!rawId || !birth) {
      metrics.patients_rejected++;
      reject('patients.csv', 'missing_id_or_invalid_birthdate', row);
      return;
    }
    const pseudoId = makePseudoId(rawId, salt);
    knownPatients.add(pseudoId);
    patientBirthDates.set(pseudoId, birth);
    insertPatient.run(pseudoId, birth, row.GENDER || null, row.RACE || null, row.ETHNICITY || null);
    metrics.patients_loaded++;
  });

  // 2. Conditions
  const insertCond = db.prepare(
    'INSERT OR IGNORE INTO conditions_clean (pseudo_id, code, description, start_date, stop_date, row_hash) VALUES (?, ?, ?, ?, ?, ?)'
  );
  await streamCsv(path.join(dataDir, 'conditions.csv'), (row) => {
    const pseudoId = row.PATIENT ? makePseudoId(row.PATIENT, salt) : null;
    if (!pseudoId || !knownPatients.has(pseudoId)) {
      metrics.orphan_records_rejected++;
      reject('conditions.csv', 'unknown_patient', row);
      return;
    }
    const start = row.START ? toCalendarDate(row.START) : null;
    if (row.START && !start) {
      metrics.invalid_date_rejected++;
      reject('conditions.csv', 'invalid_start_date', row);
      return;
    }
    const stop = row.STOP ? toCalendarDate(row.STOP) : null;
    const offset = getOffset(pseudoId);
    const sDate = applyShift(start, offset);
    const eDate = applyShift(stop, offset);
    const code = String(row.CODE || '').trim();
    const desc = String(row.DESCRIPTION || '').trim();
    const h = hashRow({ code, desc, sDate, eDate });
    const info = insertCond.run(pseudoId, code, desc, sDate, eDate, h);
    if (info.changes === 0) metrics.conditions_dedup_skipped++;
  });

  // 3. Medications
  const insertMed = db.prepare(
    'INSERT OR IGNORE INTO medications_clean (pseudo_id, code, drug_name, start_date, stop_date, row_hash) VALUES (?, ?, ?, ?, ?, ?)'
  );
  await streamCsv(path.join(dataDir, 'medications.csv'), (row) => {
    const pseudoId = row.PATIENT ? makePseudoId(row.PATIENT, salt) : null;
    if (!pseudoId || !knownPatients.has(pseudoId)) {
      metrics.orphan_records_rejected++;
      reject('medications.csv', 'unknown_patient', row);
      return;
    }
    const start = toCalendarDate(row.START);
    if (!start) {
      metrics.invalid_date_rejected++;
      reject('medications.csv', 'invalid_start_date', row);
      return;
    }
    const stop = row.STOP ? toCalendarDate(row.STOP) : null;
    const offset = getOffset(pseudoId);
    const sDate = applyShift(start, offset);
    const eDate = applyShift(stop, offset);
    const code = String(row.CODE || '').trim();
    const drug = normalizeDrug(row.DESCRIPTION);
    const h = hashRow({ code, drug, sDate, eDate });
    const info = insertMed.run(pseudoId, code, drug, sDate, eDate, h);
    if (info.changes === 0) metrics.medications_dedup_skipped++;
  });

  // 4. Observations
  const insertObs = db.prepare(
    'INSERT OR IGNORE INTO observations_clean (pseudo_id, code, value_num, unit, obs_date, row_hash) VALUES (?, ?, ?, ?, ?, ?)'
  );
  await streamCsv(path.join(dataDir, 'observations.csv'), (row) => {
    const pseudoId = row.PATIENT ? makePseudoId(row.PATIENT, salt) : null;
    if (!pseudoId || !knownPatients.has(pseudoId)) {
      metrics.orphan_records_rejected++;
      reject('observations.csv', 'unknown_patient', row);
      return;
    }
    const obsDate = toCalendarDate(row.DATE);
    if (!obsDate) {
      metrics.invalid_date_rejected++;
      reject('observations.csv', 'invalid_obs_date', row);
      return;
    }
    const val = Number(row.VALUE);
    const code = String(row.CODE || '').trim();
    const unit = normalizeUnit(row.UNITS, code);
    if (Number.isNaN(val) || !unit) {
      metrics.observations_unit_rejected++;
      reject('observations.csv', 'invalid_value_or_unit', row);
      return;
    }
    const offset = getOffset(pseudoId);
    const sDate = applyShift(obsDate, offset);
    const h = hashRow({ code, val, unit, sDate });
    insertObs.run(pseudoId, code, val, unit, sDate, h);
  });

  const upsertMetric = db.prepare(
    'INSERT INTO pipeline_metrics (rule_name, affected_rows) VALUES (?, ?) ON CONFLICT(rule_name) DO UPDATE SET affected_rows = excluded.affected_rows'
  );
  for (const [k, v] of Object.entries(metrics)) upsertMetric.run(k, v);

  // Answer the hackathon research question
  const diabetics = new Set(
    db.prepare("SELECT DISTINCT pseudo_id FROM conditions_clean WHERE code = '44054006'").all().map((r) => r.pseudo_id)
  );

  const firstMetformin = new Map();
  for (const r of db.prepare(
    "SELECT pseudo_id, MIN(start_date) AS first_date FROM medications_clean WHERE drug_name = 'metformin' GROUP BY pseudo_id"
  ).all()) {
    firstMetformin.set(r.pseudo_id, r.first_date);
  }

  let qualifyingCount = 0;
  const checkObs = db.prepare(
    "SELECT 1 FROM observations_clean WHERE pseudo_id = ? AND code = '4548-4' AND unit = '%' AND value_num > 5.7 AND obs_date > ? LIMIT 1"
  );

  for (const pid of diabetics) {
    const startDate = firstMetformin.get(pid);
    const birthDate = patientBirthDates.get(pid);
    if (!startDate || !birthDate) continue;
    if (yearsBetween(birthDate, startDate) < 18) continue;
    if (checkObs.get(pid, startDate)) qualifyingCount++;
  }

  return { metrics, research_question_count: qualifyingCount };
}