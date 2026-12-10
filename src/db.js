import { DatabaseSync } from 'node:sqlite';

export function openDb(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec(`
    create table if not exists users (id text primary key, credits integer not null default 0);
    create table if not exists ledger (
      id integer primary key autoincrement,
      user_id text not null, delta integer not null, reason text not null, stripe_event text
    );
  `);
  return db;
}
