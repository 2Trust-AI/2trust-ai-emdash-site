// A tiny D1-shaped adapter over node:sqlite, with the real migration applied.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const MIGRATION = readFileSync(new URL('../migrations/0001_traffic_v2.sql', import.meta.url), 'utf8');

class Stmt {
  constructor(db, sql, args = []) {
    this.db = db;
    this.sql = sql;
    this.args = args;
  }
  bind(...args) {
    for (const a of args) if (a === undefined) throw new TypeError('D1_TYPE_ERROR: undefined bound');
    return new Stmt(this.db, this.sql, args);
  }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { changes: Number(r.changes) } };
  }
  async all() {
    return { success: true, results: this.db.prepare(this.sql).all(...this.args) };
  }
  async first() {
    return this.db.prepare(this.sql).get(...this.args) ?? null;
  }
}

export function makeDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE page_views (id INTEGER PRIMARY KEY, ts TEXT NOT NULL, day TEXT NOT NULL, path TEXT NOT NULL, ip TEXT)');
  db.exec(MIGRATION);
  return {
    raw: db,
    prepare: (sql) => new Stmt(db, sql),
    async batch(stmts) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
