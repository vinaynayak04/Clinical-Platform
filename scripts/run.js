import 'dotenv/config';
import { openDb } from '../src/db.js';
import { runPipeline } from '../src/pipeline.js';

const args = process.argv.slice(2);
const dataIdx = args.indexOf('--data-dir');
const dataDir = dataIdx !== -1 ? args[dataIdx + 1] : null;
const shiftIdx = args.indexOf('--shift-days');
const shiftDays = shiftIdx !== -1 ? Number(args[shiftIdx + 1]) : 0;

if (!dataDir) {
  console.error('Usage: npm run pipeline -- --data-dir <path> [--shift-days 365]');
  process.exit(1);
}

const salt = process.env.PSEUDONYM_SALT || 'hackathon-local-salt-change-in-prod';
const db = openDb(process.env.DB_PATH || './data/clinical.sqlite');
const result = await runPipeline(db, dataDir, { salt, shiftDays });
console.log(JSON.stringify(result, null, 2));