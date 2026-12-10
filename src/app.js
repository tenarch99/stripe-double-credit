import express from 'express';
import Stripe from 'stripe';

// `mailer.sendReceipt` is the transactional-email provider. It can be down.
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
        db.prepare('insert or ignore into users(id) values (?)').run(userId);
        db.prepare('update users set credits = credits + ? where id = ?').run(credits, userId);
        db.prepare('insert into ledger(user_id,delta,reason,stripe_event) values (?,?,?,?)')
          .run(userId, credits, 'purchase', event.id);
        await mailer.sendReceipt(userId, credits);   // <- provider outage throws here
      } catch (err) {
        console.error('webhook failed', err.message);
        return res.status(500).send('error');         // Stripe will retry this event
      }
    }
    res.json({ received: true });
  });

  return app;
}
