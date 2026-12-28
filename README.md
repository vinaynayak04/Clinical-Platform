# Dumroo Clinical Data Platform ( Problem No. 3 )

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
