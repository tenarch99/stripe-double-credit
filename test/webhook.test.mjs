import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

const SECRET = 'whsec_test_123';
const stripe = new Stripe('sk_test_unused_offline');

function setup(ctx, { mailerDown = false } = {}) {
  const db = openDb();
  const sent = [];
  const mailer = { sendReceipt: async (u, c) => { if (mailerDown) throw new Error('mail provider 503'); sent.push([u, c]); } };
  const server = createApp({ db, webhookSecret: SECRET, mailer }).listen(0);
  ctx.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}/webhooks/stripe`;
  const balance = u => db.prepare('select credits c from users where id=?').get(u)?.c ?? 0;
  return { db, sent, server, url, balance };
}

const evt = (id, userId = 'u_1', credits = 100) => JSON.stringify({
  id, object: 'event', type: 'checkout.session.completed',
  data: { object: { id: 'cs_' + id, object: 'checkout.session', metadata: { user_id: userId, credits: String(credits) } } },
});

const post = (url, payload, secret = SECRET) => fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret }) },
  body: payload,
});

test('one purchase credits exactly once', async (ctx) => {
  const t = setup(ctx);
  assert.equal((await post(t.url, evt('evt_1'))).status, 200);
  assert.equal(t.balance('u_1'), 100);
});

test('Stripe re-delivers the same event: credited once', async (ctx) => {
  const t = setup(ctx);
  await post(t.url, evt('evt_2'));
  await post(t.url, evt('evt_2'));
  await post(t.url, evt('evt_2'));
  assert.equal(t.balance('u_1'), 100);
});

test('concurrent duplicate deliveries: credited once', async (ctx) => {
  const t = setup(ctx);
  await Promise.all(Array.from({ length: 8 }, () => post(t.url, evt('evt_3'))));
  assert.equal(t.balance('u_1'), 100);
});

test('mail provider down: credits once even though Stripe keeps retrying', async (ctx) => {
  const t = setup(ctx, { mailerDown: true });
  for (let i = 0; i < 4; i++) await post(t.url, evt('evt_4'));   // Stripe retry schedule
  assert.equal(t.balance('u_1'), 100);
});

test('two genuinely different purchases both credit', async (ctx) => {
  const t = setup(ctx);
  await post(t.url, evt('evt_5a', 'u_1', 100));
  await post(t.url, evt('evt_5b', 'u_1', 250));
  assert.equal(t.balance('u_1'), 350);
});

test('one ledger row per Stripe event, and ledger sums to balance', async (ctx) => {
  const t = setup(ctx);
  await post(t.url, evt('evt_6'));
  await post(t.url, evt('evt_6'));
  const sum = t.db.prepare('select coalesce(sum(delta),0) s from ledger where user_id=?').get('u_1').s;
  assert.equal(t.db.prepare("select count(*) c from ledger where stripe_event='evt_6'").get().c, 1);
  assert.equal(sum, t.balance('u_1'));
});

test('forged signature is rejected, nothing credited', async (ctx) => {
  const t = setup(ctx);
  const r = await post(t.url, evt('evt_7'), 'whsec_attacker');
  assert.equal(r.status, 400);
  assert.equal(t.balance('u_1'), 0);
});
