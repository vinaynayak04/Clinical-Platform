import 'dotenv/config';
import express from 'express';
import { fileURLToPath } from 'url';
import { openDb } from './db.js';

const MIN_CELL_SIZE = 10;

export function createApp(db) {
  const app = express();

  function respondSuppressedOrCount(res, count, meta = {}) {
    if (count < MIN_CELL_SIZE) {
      return res.status(403).json({
        error: 'SMALL_CELL_SUPPRESSED',
        message: `Query refused: aggregate count is under ${MIN_CELL_SIZE}.`,
        ...meta,
      });
    }
    return res.json({ count, min_cell_size: MIN_CELL_SIZE, ...meta });
  }

  app.get('/api/counts/diagnosis', (req, res) => {
    const code = String(req.query.code || '44054006');
    const row = db
      .prepare('SELECT COUNT(DISTINCT pseudo_id) AS c FROM conditions_clean WHERE code = ?')
      .get(code);
    respondSuppressedOrCount(res, row.c, { code });
  });

  app.get('/api/counts/drug', (req, res) => {
    const name = String(req.query.name || 'metformin').toLowerCase();
    const row = db
      .prepare('SELECT COUNT(DISTINCT pseudo_id) AS c FROM medications_clean WHERE drug_name = ?')
      .get(name);
    respondSuppressedOrCount(res, row.c, { drug: name });
  });

  app.get('/api/counts/lab', (req, res) => {
    const code = String(req.query.code || '4548-4');
    const gt = req.query.gt !== undefined ? Number(req.query.gt) : 5.7;
    const row = db
      .prepare('SELECT COUNT(DISTINCT pseudo_id) AS c FROM observations_clean WHERE code = ? AND value_num > ?')
      .get(code, gt);
    respondSuppressedOrCount(res, row.c, { code, gt });
  });

  return app;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const db = openDb(process.env.DB_PATH || './data/clinical.sqlite');
  const app = createApp(db);
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Query API listening on http://localhost:${port}`));
}