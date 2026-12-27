import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';

export function openDb(dbPath = './data/clinical.sqlite') {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS patients (
      pseudo_id TEXT PRIMARY KEY,
      birth_date TEXT NOT NULL,
      gender TEXT,
      race TEXT,
      ethnicity TEXT
    );

    CREATE TABLE IF NOT EXISTS conditions_clean (
      pseudo_id TEXT NOT NULL,
      code TEXT NOT NULL,
      description TEXT NOT NULL,
      start_date TEXT,
      stop_date TEXT,
      row_hash TEXT NOT NULL,
      UNIQUE(pseudo_id, code, start_date, stop_date, row_hash)
    );

    CREATE TABLE IF NOT EXISTS medications_clean (
      pseudo_id TEXT NOT NULL,
      code TEXT,
      drug_name TEXT NOT NULL,
      start_date TEXT NOT NULL,
      stop_date TEXT,
      row_hash TEXT NOT NULL,
      UNIQUE(pseudo_id, code, drug_name, start_date, row_hash)
    );

    CREATE TABLE IF NOT EXISTS observations_clean (
      pseudo_id TEXT NOT NULL,
      code TEXT NOT NULL,
      value_num REAL NOT NULL,
      unit TEXT NOT NULL,
      obs_date TEXT NOT NULL,
      row_hash TEXT NOT NULL,
      UNIQUE(pseudo_id, code, obs_date, value_num, unit, row_hash)
    );

    CREATE TABLE IF NOT EXISTS rejected_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_file TEXT NOT NULL,
      reason TEXT NOT NULL,
      raw_excerpt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pipeline_metrics (
      rule_name TEXT PRIMARY KEY,
      affected_rows INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cond_code ON conditions_clean(code, pseudo_id);
    CREATE INDEX IF NOT EXISTS idx_med_drug ON medications_clean(drug_name, pseudo_id, start_date);
    CREATE INDEX IF NOT EXISTS idx_obs_code ON observations_clean(code, pseudo_id, obs_date);
  `);

  return db;
}