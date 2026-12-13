#!/usr/bin/env node
/*
 * One-off migration to the booking engine data shape.
 *
 * SAFETY:
 *   - Dry run is the default. Nothing is written without --apply.
 *   - --apply also requires --backup-confirmed. Take a backup first:
 *       mongodump --uri "$ATLASDB_URL" --out ./backup-$(date +%Y%m%d)
 *     and check that it restores (mongorestore --dryRun ...).
 *   - Nothing is deleted. Legacy fields are kept (bookings get a `legacy` copy).
 *   - Night collisions in legacy data (real double-bookings caused by the old
 *     race) are REPORTED, never resolved automatically.
 *
 * Usage:
 *   node scripts/migrate-booking-engine.js                 # dry run, prints report
 *   node scripts/migrate-booking-engine.js --apply --backup-confirmed
 */
const mongoose = require("mongoose");
const config = require("../config/booking");
const { toDateStr, enumerateNights, todayInTz, daysBetween } = require("../utils/dates");
const { mulDivRoundHalfUp } = require("../utils/money");

const toPaise = (rupees) => (typeof rupees === "number" && rupees >= 0 ? Math.round(rupees * 100) : null);

async function run({ apply = false, backupConfirmed = false, now = new Date(), log = console.log } = {}) {
  if (apply && !backupConfirmed) {
    throw new Error("Refusing to --apply without --backup-confirmed. Take a mongodump backup first.");
  }
  const db = mongoose.connection.db;
  const listings = db.collection("listings");
  const bookings = db.collection("bookings");
  const nightsCol = db.collection("bookingnights");
  const report = { mode: apply ? "apply" : "dry-run", listings: [], bookings: [], nightClaims: [], collisions: [], skipped: [] };

  // 1. Listings with only a rupee price
  const legacyListings = await listings
    .find({ "pricing.nightlyPaise": { $exists: false }, price: { $type: "number" } })
    .toArray();
  for (const l of legacyListings) {
    const nightlyPaise = toPaise(l.price);
    if (nightlyPaise === null) {
      report.skipped.push({ listing: String(l._id), reason: "invalid price" });
      continue;
    }
    const set = {
      "pricing.nightlyPaise": nightlyPaise,
      "pricing.cleaningFeePaise": mulDivRoundHalfUp(nightlyPaise, config.LEGACY_CLEANING_FEE_BPS, 10000),
    };
    if (!l.timezone) set.timezone = config.DEFAULT_TIMEZONE;
    if (!l.maxGuests) set.maxGuests = config.DEFAULT_MAX_GUESTS;
    report.listings.push({ listing: String(l._id), set });
    if (apply) await listings.updateOne({ _id: l._id, "pricing.nightlyPaise": { $exists: false } }, { $set: set });
  }

  // 2. Legacy bookings (Date check-ins or no paise snapshot)
  const legacyBookings = await bookings
    .find({ $or: [{ checkIn: { $type: "date" } }, { "pricing.totalPaise": { $exists: false } }] })
    .toArray();
  for (const b of legacyBookings) {
    const checkIn = toDateStr(b.checkIn);
    const checkOut = toDateStr(b.checkOut);
    const nights = typeof checkIn === "string" && typeof checkOut === "string" ? daysBetween(checkIn, checkOut) : null;
    const set = {
      checkIn,
      checkOut,
      nights: nights || b.numberOfNights || null,
      listingTimezone: b.listingTimezone || config.DEFAULT_TIMEZONE,
      cancellationPolicy: b.cancellationPolicy || config.DEFAULT_CANCELLATION_POLICY,
      pricing: {
        version: "legacy_v0",
        currency: "INR",
        nights: nights || b.numberOfNights || 0,
        nightlyBasePaise: toPaise(b.nightlyRate) || 0,
        nightlySubtotalPaise: (toPaise(b.nightlyRate) || 0) * (nights || 0),
        lengthDiscountBps: 0,
        lengthDiscountPaise: 0,
        nightlyAfterDiscountPaise: (toPaise(b.nightlyRate) || 0) * (nights || 0),
        cleaningFeePaise: toPaise(b.cleaningFee) || 0,
        serviceFeePaise: toPaise(b.serviceFee) || 0,
        taxRateBps: 0,
        taxPaise: 0,
        taxableBasePaise: toPaise(b.totalPrice) || 0,
        totalPaise: toPaise(b.totalPrice) || 0,
      },
      legacy: {
        checkIn: b.checkIn,
        checkOut: b.checkOut,
        nightlyRate: b.nightlyRate,
        numberOfNights: b.numberOfNights,
        cleaningFee: b.cleaningFee,
        serviceFee: b.serviceFee,
        totalPrice: b.totalPrice,
        status: b.status,
      },
    };
    if (b.status === "pending") set.status = "expired";
    report.bookings.push({ booking: String(b._id), from: b.status, to: set.status || b.status });
    if (apply) await bookings.updateOne({ _id: b._id }, { $set: set });
  }

  // 3. Night claims for future confirmed bookings that own no nights yet
  const candidates = apply
    ? await bookings.find({ status: "confirmed" }).toArray()
    : legacyBookings.filter((b) => b.status === "confirmed").map((b) => ({ ...b, checkIn: toDateStr(b.checkIn), checkOut: toDateStr(b.checkOut) }));
  for (const b of candidates) {
    const tz = b.listingTimezone || config.DEFAULT_TIMEZONE;
    if (typeof b.checkOut !== "string" || b.checkOut <= todayInTz(tz, now)) continue;
    if (await nightsCol.countDocuments({ booking: b._id })) continue; // already claimed
    const nights = enumerateNights(b.checkIn, b.checkOut);
    const taken = await nightsCol.find({ listing: b.listing, night: { $in: nights } }).toArray();
    if (taken.length) {
      report.collisions.push({
        booking: String(b._id),
        listing: String(b.listing),
        nights: taken.map((n) => n.night),
        heldBy: [...new Set(taken.map((n) => String(n.booking)))],
      });
      continue;
    }
    report.nightClaims.push({ booking: String(b._id), nights });
    if (apply) {
      try {
        await nightsCol.insertMany(nights.map((night) => ({ listing: b.listing, night, booking: b._id, createdAt: now })), { ordered: true });
      } catch (err) {
        await nightsCol.deleteMany({ booking: b._id });
        report.collisions.push({ booking: String(b._id), listing: String(b.listing), error: "collision during claim" });
      }
    }
  }

  log(JSON.stringify({
    mode: report.mode,
    listingsToUpdate: report.listings.length,
    bookingsToUpdate: report.bookings.length,
    nightClaims: report.nightClaims.length,
    collisions: report.collisions,
    skipped: report.skipped,
  }, null, 2));
  return report;
}

module.exports = { run };

if (require.main === module) {
  if (process.env.NODE_ENV !== "production") require("dotenv").config();
  const apply = process.argv.includes("--apply");
  const backupConfirmed = process.argv.includes("--backup-confirmed");
  (async () => {
    if (!process.env.ATLASDB_URL) throw new Error("ATLASDB_URL is not set");
    await mongoose.connect(process.env.ATLASDB_URL);
    await run({ apply, backupConfirmed });
    await mongoose.disconnect();
  })().catch(async (err) => {
    console.error(err.message);
    await mongoose.disconnect();
    process.exit(1);
  });
}
