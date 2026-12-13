// Process entry point: connects to MongoDB, then starts listening.
// app.js only builds the Express app so tests can import it without side effects.
const mongoose = require("mongoose");
const app = require("./app.js");

async function start() {
  const dbUrl = process.env.ATLASDB_URL;
  if (!dbUrl) {
    console.error("ATLASDB_URL is not set. Copy .env.example to .env and fill it in.");
    process.exit(1);
  }
  await mongoose.connect(dbUrl);
  console.log("connected to DB");

  // The booking guarantee depends on unique indexes; refuse to start without them.
  const Booking = require("./models/booking");
  const BookingNight = require("./models/bookingNight");
  await Promise.all([Booking.init(), BookingNight.init()]);
  console.log("booking indexes ready");

  // Backstop for lazy hold expiry / completion (every step is CAS, safe on many instances).
  require("./services/sweeper").start();

  const PORT = process.env.PORT || 8080;
  return app.listen(PORT, () => {
    console.log(`server is listening on port ${PORT}`);
  });
}

module.exports = { start };

if (require.main === module) {
  start().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
