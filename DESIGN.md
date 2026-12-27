Here is the complete content for the four missing submission files (`.gitignore`, `.env.example`, `README.md`, and `DESIGN.md`).

### 1. `.gitignore`

```gitignore
# Dependencies
node_modules/

# Environment variables & secrets
.env
.env.local

# Raw datasets & generated SQLite databases
data/
*.sqlite
*.sqlite-shm
*.sqlite-wal
coherent-clinical-data-csv/
*.zip
*.csv

# OS / editor artifacts
.DS_Store
Thumbs.db

```

---

### 2. `.env.example`

```env
PORT=3000
DB_PATH=./data/clinical.sqlite
PSEUDONYM_SALT=replace-with-a-random-local-salt

```

---

### 3. `README.md`

```markdown
# Dumroo Clinical Data Platform

A reusable Node.js + Express + SQLite pipeline and query API for Dumroo Hackathon 2026 (Problem 3: Mini Clinical Data Platform). It streams the synthetic Coherent clinical CSV dataset, logs rejected rows with reasons, normalizes dates/drugs/units, pseudonymizes patient identifiers, and serves aggregate cohort counts with small-cell suppression (`< 10`).

## Project Structure

- `scripts/run.js`: Single-command CLI entry point for ingestion, normalization, pseudonymization, and research-question evaluation.
- `src/db.js`: SQLite database setup using Node's built-in `node:sqlite` (`DatabaseSync`), WAL mode, indexes, audit log, and metrics tables.
- `src/pipeline.js`: Streaming CSV parser, date/drug/unit normalization, deduplication, optional per-patient date shifting, and cohort calculation.
- `src/server.js`: Express API exporting `createApp(db)` and starting the HTTP server when run directly.
- `src/tests/bad_inputs.js`: Self-contained test harness verifying unit rejection, invalid dates, orphan patients, audit logging, and HTTP `403` small-cell suppression.

## Setup

1. Install dependencies (no native `better-sqlite3` build required on Node.js v24):
   ```bash
   npm install

```

2. Copy `.env.example` to `.env` and set a local salt:
```env
PORT=3000
DB_PATH=./data/clinical.sqlite
PSEUDONYM_SALT=replace-with-a-local-salt

```



## Run Commands

### 1. Bad-input and suppression tests

```bash
npm run test:bad

```

### 2. Pipeline on a dataset folder

```bash
npm run pipeline -- --data-dir "C:\path\to\coherent-clinical-data-csv"

```

### 3. Bonus date-shift invariance check

Write to a separate database file so you do not collide with an active server or lock the baseline database:

```cmd
set DB_PATH=./data/clinical_shifted.sqlite
npm run pipeline -- --data-dir "C:\path\to\coherent-clinical-data-csv" --shift-days 365
set DB_PATH=

```

Confirm `research_question_count` matches the unshifted run.

### 4. Query API

```bash
npm run serve

```

Endpoints (aggregate counts only; counts under `10` return HTTP `403` with `SMALL_CELL_SUPPRESSED`):

* `GET /api/counts/diagnosis?code=44054006`
* `GET /api/counts/drug?name=metformin`
* `GET /api/counts/lab?code=4548-4&gt=5.7`

## Research Question Logic

Counts patients who:

* Have a `"Diabetes"` / SNOMED `44054006` condition record (any date).
* Have an earliest `metformin` start date at which their age from `BIRTHDATE` is `>= 18`.
* Have at least one LOINC `4548-4` HbA1c observation in `%` with value `> 5.7` on a calendar day strictly after their first metformin date.

## Submission Hygiene

* Do **not** commit or upload raw CSV files, SQLite databases (`data/`, `*.sqlite*`), `.env`, secrets, or real patient data.
* Dataset attribution: Coherent Data Set, MITRE, CC BY 4.0 (synthetic data only).

```

---

### 4. `DESIGN.md`

```markdown
# Design Document — Dumroo Clinical Data Platform

## 1. Architecture
The platform is built in Node.js (v24) using streaming CSV parsing (`csv-parse`), Node's built-in `node:sqlite` (`DatabaseSync`) with WAL mode, and an Express aggregate-only Query API.
- **Ingestion & Audit (`src/pipeline.js`, `src/db.js`)**: Streams `patients.csv` (3,539 rows), `conditions.csv` (35,874 rows), `medications.csv` (371,210 rows), and `observations.csv` (1,480,409 rows) into SQLite without loading the full ~340 MB dataset into RAM. Every dropped or rejected row is written to `rejected_records` with `source_file`, `reason`, and a truncated `raw_excerpt`.
- **Normalization**:
  - **Dates**: Normalized to `YYYY-MM-DD` calendar dates as written; invalid calendar rollovers (e.g., `2099-02-30`) are rejected.
  - **Drugs**: Normalized to lowercase generic names (mapping all variations containing `metformin` to `metformin`).
  - **Units**: LOINC `4548-4` (HbA1c) accepts `%` / `percent` only; wrong units (e.g., `mmol/mol`) and non-numeric values are rejected.
  - **Referential Integrity & Deduplication**: Orphan records whose `PATIENT` does not exist in `patients.csv` are rejected. Duplicate records are skipped via `UNIQUE` constraints and SHA-256 row hashes, tracked in `pipeline_metrics`.
- **Privacy & Pseudonymization**:
  - Names, addresses, and raw identifiers are stripped during ingestion.
  - Patient IDs are replaced with deterministic `HMAC-SHA256` tokens (`P_<16-hex>`) using `PSEUDONYM_SALT`.
  - **Optional Bonus — Date Shifting (`--shift-days N`)**: Applies a deterministic per-patient day offset across all four files so relative intervals (age at first metformin, HbA1c strictly after first metformin) remain invariant.
- **Query API (`src/server.js`)**: Returns aggregate counts only (`/api/counts/diagnosis`, `/api/counts/drug`, `/api/counts/lab`) and suppresses any count `< 10` with HTTP `403 SMALL_CELL_SUPPRESSED`.

## 2. Bad-Input Verification (`npm run test:bad`)
An isolated temporary fixture test suite verifies:
1. HbA1c in `mmol/mol` is rejected and logged (`invalid_value_or_unit`).
2. Impossible calendar date (`2099-02-30`) is rejected and logged (`invalid_start_date`).
3. Condition record for an unknown patient is rejected and logged (`unknown_patient`).
4. Targeted API query (`GET /api/counts/lab?code=4548-4&gt=99`) returns HTTP `403 SMALL_CELL_SUPPRESSED`.

## 3. Defending Against Differencing & Inference Attacks
While single-query suppression (`k >= 10`) blocks direct singling out, overlapping queries can reveal one person (e.g., `count(A) - count(A AND NOT B) = 1`). In a production deployment, I would add:
- **Differential Privacy**: Inject calibrated Laplace/Gaussian noise into returned counts and track a per-user privacy budget (`epsilon`).
- **Query Auditing & Rate Limiting**: Log query predicates per authenticated researcher and block closely overlapping predicate pairs.
- **Minimum Step / Complementary Suppression**: Round counts to fixed buckets (e.g., nearest 5) and suppress complementary cells when a filter narrows a previous cohort by `< 10` records.

## 4. Limits & What Was Left Out
- **Cross-query privacy engine**: Documented above rather than coded, per hackathon scope.
- **Drug & unit ontologies**: Generic mapping focuses on `metformin` and HbA1c (`4548-4` in `%`) rather than full RxNorm/UCUM conversion tables (e.g., converting `mmol/mol` to `%` instead of rejecting it).
- **UI Dashboard**: Omitted to prioritize pipeline correctness, privacy guarantees, and automated tests.

## 5. AI Log
- **Used AI for**: Initial project scaffolding, streaming `csv-parse` pipeline logic, `bad_inputs.js` test harness, `README.md`, and `DESIGN.md`.
- **What AI got wrong**:
  1. Recommended `better-sqlite3` (`11.10.0`), which failed to install on Windows with Node.js v24.12.0 due to missing prebuilt binaries and no Visual Studio C++ build tools.
  2. Generated `src/tests/bad_inputs.js` expecting `createApp(db)` from `src/server.js`, which initially threw `TypeError: createApp is not a function`.
  3. First date-shift run hit `Error: database is locked` (`SQLITE_BUSY`) because it targeted the same SQLite file as the baseline database.
- **What I changed**:
  1. Replaced `better-sqlite3` with Node's built-in `node:sqlite` (`DatabaseSync`) in `src/db.js` and removed the native dependency.
  2. Refactored `src/server.js` to export `createApp(db)` and guard `app.listen(...)` with `import.meta.url`.
  3. Ran the bonus `--shift-days 365` check against a separate database (`./data/clinical_shifted.sqlite`) using `DB_PATH`.

```