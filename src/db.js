import { DatabaseSync } from 'node:sqlite';

export function openDb(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec(`
    create table if not exists users (id text primary key, credits integer not null default 0);
    create table if not exists ledger (
      id integer primary key autoincrement,
      user_id text not null, delta integer not null, reason text not null, stripe_event text
    );
    -- one row per Stripe event already handled
    create table if not exists processed_events (event_id text primary key, processed_at text not null default (datetime('now')));
    -- receipts wait here so a mail outage cannot fail the webhook
    create table if not exists outbox (id integer primary key autoincrement, kind text not null, payload text not null, sent_at text);
  `);
  return db;
}
