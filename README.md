# stripe-double-credit

A Stripe webhook that credits a customer more than once, and the fix.

![before and after test runs](docs/before-after.png)

Demo repo, not a client project. It reproduces something I see a lot in apps where checkout was added with an AI builder.

## What was wrong

Two things, and they feed each other.

1. The handler adds credits every time `checkout.session.completed` arrives. Stripe delivers events at least once, so repeats are normal.
2. The receipt email was sent after the credit, in the same `try`. If the mail provider is down the handler returns 500, Stripe retries for days, and each retry credits again.

In the tests that gives a balance of 300 after three deliveries of the same event, 800 after eight at once, and 400 after four retries with the mail provider down. It should be 100 every time.

## The fix

The event id goes into a `processed_events` table (primary key) in the same transaction as the credit and the ledger row. A repeat delivery inserts nothing and still gets a 200. The receipt goes into an `outbox` table and is sent after the commit, so a mail outage no longer fails the webhook. A real database error still returns 500, and retrying is now safe.

## Run it

Needs Node 22 or newer (it uses the built-in `node:sqlite`).

```
npm install
git checkout broken && npm test   # 4 tests fail
git checkout main && npm test     # all 7 pass
```

The tests sign payloads with Stripe's `generateTestHeaderString` and the app checks them with `constructEvent`.

## Limits

The "concurrent" test runs in one Node process against SQLite, so it checks the logic but not a race between two servers. On Postgres the same `insert ... on conflict do nothing` on a primary key gives you that. Something still needs to retry unsent rows in `outbox` (`drainOutbox` is exported for that). On a real job I would also reconcile the ledger against Stripe balance transactions once a day.
