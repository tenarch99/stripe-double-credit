import express from 'express';
import Stripe from 'stripe';

// `mailer.sendReceipt` is the transactional-email provider. It can be down.
export async function drainOutbox(db, mailer) {
  for (const row of db.prepare('select id,payload from outbox where sent_at is null order by id').all()) {
    const { userId, credits } = JSON.parse(row.payload);
    await mailer.sendReceipt(userId, credits);
    db.prepare("update outbox set sent_at = datetime('now') where id = ?").run(row.id);
  }
}

export function createApp({ db, webhookSecret, mailer }) {
  const stripe = new Stripe('sk_test_unused_offline');
  const app = express();

  app.post('/webhooks/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], webhookSecret);
    } catch {
      return res.status(400).send('bad signature');
    }

    if (event.type === 'checkout.session.completed') {
      const s = event.data.object;
      const userId = s.metadata.user_id;
      const credits = Number(s.metadata.credits);

      try {
        // One transaction: claim the event id + credit + ledger + queue the receipt.
        // PRIMARY KEY on event_id makes a duplicate delivery a no-op, even when
        // two deliveries race.
        db.exec('begin immediate');
        try {
          const claimed = db.prepare('insert or ignore into processed_events(event_id) values (?)').run(event.id);
          if (claimed.changes === 1) {
            db.prepare('insert or ignore into users(id) values (?)').run(userId);
            db.prepare('update users set credits = credits + ? where id = ?').run(credits, userId);
            db.prepare('insert into ledger(user_id,delta,reason,stripe_event) values (?,?,?,?)')
              .run(userId, credits, 'purchase', event.id);
            db.prepare('insert into outbox(kind,payload) values (?,?)')
              .run('receipt', JSON.stringify({ userId, credits }));
          }
          db.exec('commit');
        } catch (e) { db.exec('rollback'); throw e; }
      } catch (err) {
        console.error('webhook failed', err.message);
        return res.status(500).send('error');         // genuine failure -> Stripe retries, safely
      }
      // Best-effort, outside the money path. Failure leaves the row in the outbox for a worker.
      drainOutbox(db, mailer).catch(() => {});
    }
    res.json({ received: true });
  });

  return app;
}
