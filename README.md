# Roamly

A rental marketplace (listings, reviews, image uploads, maps) with a booking engine built for correctness under concurrency: the database, not application code, guarantees that a night can never be booked twice.

**Stack:** Node.js 24 · Express 4 · EJS (ejs-mate) · MongoDB / Mongoose 8 · Passport (local) · Cloudinary · Mapbox · Razorpay (test mode, optional).

Design documents and the task checklist live in [`.kiro/specs/roamly-booking-engine/`](.kiro/specs/roamly-booking-engine/) (`requirements.md`, `design.md`, `tasks.md`, `audit.md`).

## Features

- **Listings** with images (Cloudinary), geocoded map pins (Mapbox), categories, and host-editable pricing settings (nightly rate, cleaning fee, weekend multiplier, weekly/monthly discounts, seasonal rules). Country and timezone are dropdowns validated server-side. The location is geocoded as "Location, Country"; a place that can't be found, or that Mapbox places in a different country, is rejected with a form error instead of being saved. A listing with no usable pin shows "Location map unavailable".
- **Booking engine**: 10-minute holds, checkout, confirmation, cancellation, completion. Dates are calendar dates, stays are `[checkIn, checkOut)`.
- **Dashboards**: guest "My Trips" (Upcoming / Current / Past / Cancelled) and a host bookings page with filters and earnings.
- **Pricing and refunds** computed in integer paise, snapshotted onto every booking (rules below).
- **Search**: price, guests and date-availability filters with pagination.
- **Wishlist** and **reviews**. A review is allowed only after a completed stay, once per booking.
- **Payments**: a simulated checkout (default) and a Razorpay **test-mode** adapter (see "Payments" for what is and is not verified).
- **Security hardening**: CSRF tokens on every state-changing request, escaped inline JSON and map popups, no emails in page source, `HttpOnly` / `SameSite=Lax` / `Secure` (production) cookies, POST-only logout, async errors routed to an error page.

## Quick start

```bash
cp .env.example .env      # fill in values (names listed below)
npm install
npm start                 # node server.js -> http://localhost:8080
```

You need a reachable MongoDB (`ATLASDB_URL`). `npm start` also builds indexes and starts the background hold sweeper.

### Environment variables (names only)

| Name | Purpose |
|---|---|
| `NODE_ENV` | `production` disables dotenv and enables secure cookies |
| `PORT` | HTTP port (default 8080) |
| `ATLASDB_URL` | MongoDB connection string |
| `SECRET` | Session and session-store encryption secret |
| `CLOUD_NAME`, `CLOUD_API_KEY`, `CLOUD_API_SECRET` | Cloudinary image uploads |
| `MAP_TOKEN` | Mapbox token (geocoding and map) |
| `PAYMENTS_PROVIDER` | `simulated` (default) or `razorpay` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay **test** keys; used only when `PAYMENTS_PROVIDER=razorpay` |

Never commit `.env`. Only `.env.example` (names, no values) is tracked.

### Sample data

`node init/index.js --confirm` replaces **all** listings in the target database with sample data. It refuses to run without `--confirm` or when `NODE_ENV=production`. The 29 samples use hand-entered coordinates and timezones from `init/coordinates.js` (no Mapbox call while seeding); set `SEED_OWNER_ID` to an existing user's id.

## Tests

```bash
npm test                                          # whole suite (several minutes)
npm run test:one -- tests/http/cancel.test.js     # one file
npm run test:coverage                             # whole suite with Node's built-in coverage
```

The suite uses Node's built-in runner, `supertest` and `mongodb-memory-server` (each test file starts its own in-memory MongoDB, so a first run downloads a MongoDB binary). It needs no `.env`, Atlas, Cloudinary, Mapbox or Razorpay access: external services are stubbed in `tests/helpers/stubs.js`. Time-dependent tests freeze the clock (`utils/clock.js`) instead of waiting.

`tests/acceptance/acceptance.test.js` is the consolidated acceptance suite: one named test for each scenario in Requirement 17.2 (parallel booking, adjacent stays, idempotent retry, pricing boundaries, refund boundaries, cancellation releasing nights, review gating, unauthorized access). Finer-grained cases are in `tests/unit`, `tests/integration` and `tests/http`.

Under heavy machine load a test file can fail with `Instance failed to start within 10000ms` (the in-memory MongoDB startup timeout). That is environmental; rerun the file.

## Booking flow

1. **Reserve** (`POST /bookings`) creates a `pending_hold` booking that owns its nights for **10 minutes**.
2. **Checkout** (`/bookings/:id/checkout`) shows the snapshotted total and the hold countdown. A successful payment moves the booking to `confirmed`. The amount always comes from the booking's snapshot; any amount sent by the browser is ignored.
3. After the check-out date (listing timezone) a confirmed booking becomes `completed`. This is derived on read and also applied by the background sweep.
4. Holds that time out become `expired`. Requests that lose a race become `conflict`. Cancellations become `cancelled`. All three release their nights.

Fixed limits: stays up to 30 nights, bookings up to 365 days ahead, existing listings allow 8 guests, a host cannot book their own listing. Only a booking's guest or host can view or cancel it. Listings with upcoming bookings cannot be deleted.

Dates are `YYYY-MM-DD`. A stay occupies nights `[checkIn, checkOut)`, so the check-out day is free and never charged. "Today" is evaluated in the listing's timezone (default `Asia/Kolkata`).

## Architecture notes

### How double-booking is prevented

Availability is enforced by the **database**, not by a read-then-insert check:

- Every occupied night is one `BookingNight` document `{ listing, night, booking }`, with a **unique index on `{ listing: 1, night: 1 }`**.
- `createHold` inserts the booking, then inserts its nights in date order. If any insert fails with a duplicate-key error, it deletes the nights this booking managed to insert and marks the booking `conflict` (HTTP 409).
- When 20 identical requests race, all of them try to insert the same first night. Exactly one succeeds and the others fail before inserting anything. This is tested over HTTP and at the service level.
- Holds that have timed out are expired **lazily** wherever they could block someone (hold creation, availability checks, checkout), and by a background sweep that also recovers nights left behind by a crash.

### Idempotency

The booking form carries a server-generated key. A unique `{ guest, idempotencyKey }` index plus a SHA-256 hash of the request mean a retry with the same request returns the original booking, while the same key with a different request returns 409.

### Pricing (integer paise)

- Nightly price per night, multiplied by the weekend multiplier (**Friday and Saturday nights**) and any matching seasonal multiplier; the multipliers stack and round once per night.
- Length discount: **10% from 7 nights, 20% from 28 nights**; they do not stack, the larger applies.
- Cleaning fee, then a **15% service fee**, then a flat **12% tax**. The tax is **illustrative only and is not GST-compliant**.
- The full breakdown and the cancellation policy are snapshotted onto the booking, so later listing edits never change an existing booking.

### Cancellation and refunds

- Guest cancellation, only before the check-in day (listing timezone): **7+ days before** refunds 100% of nightly + cleaning; **3-6 days** 50% of nightly + cleaning; **under 3 days** cleaning only. The service fee is not refunded; tax is refunded proportionally. Amounts floor to the paise.
- Host cancellation refunds everything, including the service fee.
- A refund preview is shown before the guest confirms, and equals the stored refund.
- Cancelling a paid booking refunds its payment.

### Payments

- **Simulated provider (default, tested):** the checkout page offers a simulated success or failure. A payment that arrives after the hold expired is refunded, not confirmed.
- **Razorpay test mode (code-complete, mock-tested, not live-tested):** the server creates the order from the snapshotted total, verifies the checkout signature, handles webhooks idempotently (raw-body HMAC at `/webhooks/razorpay`), and records refunds on the booking. A frontend "success" alone never confirms a booking. The tests run against a mocked HTTP transport; **this project has not been run against the real Razorpay API.** Razorpay is used only when `PAYMENTS_PROVIDER=razorpay` and keys are set; otherwise the simulated provider is active.

### Security notes

- CSRF: a per-session token is required on every state-changing request.
- The signup page's live email/username checks are kept for usability. Signup already reveals whether a name exists, so the residual enumeration risk is accepted and mitigated: string-only input, a per-IP limit (30 per 10 minutes, in memory per process) and CSRF.
- Known limitation: the rate limiter is in-process, so it is not shared across multiple instances.

### Migration

`scripts/migrate-booking-engine.js` upgrades old booking and listing documents to the new shape. It is a **dry run by default** and reports what it would change.

## Project layout

```
app.js             Express app (importable, no side effects)
server.js          connects to MongoDB, builds indexes, starts the sweeper, listens
config/booking.js  booking constants (hold length, limits, fees, policy)
models/            Listing, Booking, BookingNight, Payment, Review, User, ...
services/          booking logic (no req/res): bookings, pricing, refunds, checkout,
                   state machine, sweeper, payments/ (simulated + Razorpay)
controller/        thin HTTP handlers
routes/            Express routers
utils/             dates, money (integer paise), clock, errors, rate limit
views/             EJS templates
scripts/           migration (dry-run by default)
init/              dev-only sample data seeder
tests/             acceptance, unit, integration and HTTP tests
```

## Not included

Docker, docker-compose and CI workflows are **not** part of this project yet. The checklist items for them are marked deferred in `tasks.md`.
