# Rescue #2 — Stripe webhook firing twice and double-crediting

![before and after test runs](docs/before-after.png)

**Symptom:** "Some customers got double credits" / "balance is higher than what they paid for".
**Root cause (two bugs that compound):**
1. The handler credits on *every delivery* of `checkout.session.completed`. Stripe delivers at-least-once, so duplicates are normal.
2. The receipt email is sent *after* the credit, inside the same `try`. When the mail provider has an outage, the handler returns 500, so Stripe retries the event for up to 3 days, and every retry credits again.

> Self-built demo repo that reproduces a very common failure pattern. It is not a client project.

## Before / after
The tag `broken` marks the version as received; `main` has the fix on top. `git diff broken main -- src api vite.config.js` is the whole rescue.

| Scenario | Before | After |
|---|---|---|
| Same event delivered 3x | balance **300** | 100 |
| 8 simultaneous deliveries | balance **800** | 100 |
| Mail provider down, Stripe retries 4x | balance **400** | 100 |
| Two different purchases | 350 | 350 |
| Forged signature | rejected | rejected |

## Reproduce
```bash
npm install
git checkout broken && npm test   # 4 failures = the bug
git checkout main   && npm test  # 7 passing
```
Requires Node 22+ (uses the built-in `node:sqlite`). Signatures are real: tests sign payloads with `stripe.webhooks.generateTestHeaderString` and the app verifies with `constructEvent`.

## The fix
* `processed_events(event_id PRIMARY KEY)`: the event id is claimed in the same transaction as the credit and ledger row. Duplicate deliveries insert nothing and still return 200.
* Receipt emails go to an `outbox` table and are sent best-effort after commit. A mail outage can no longer fail the webhook, so Stripe stops retrying.
* Real failures (DB error) still return 500, and a retry is now safe.

## Honest limits
* The "concurrent" test runs in one Node process on SQLite, so it proves the logic, not multi-instance races. In production Postgres the same `insert ... on conflict do nothing` on a primary key gives the same guarantee across instances.
* A worker/cron should also drain the `outbox` for rows left unsent by an outage (`drainOutbox` is exported).
* Also worth adding in a real engagement: reconcile ledger vs Stripe balance transactions daily.
