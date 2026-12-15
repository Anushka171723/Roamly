// Dev-only seed script. It DELETES every listing in the target database and
// replaces them with sample data, so it refuses to run without --confirm and
// never runs in production.
//   node init/index.js --confirm
const mongoose = require("mongoose");
const initData = require("./data.js");
const Listing = require("../models/listing.js");

if (process.env.NODE_ENV !== "production") {
  require("dotenv").config();
}

const MONGO_URL = process.env.ATLASDB_URL || "mongodb://127.0.0.1:27017/wanderlust";
// Owner for the sample listings: set SEED_OWNER_ID to an existing user's _id.
const OWNER_ID = process.env.SEED_OWNER_ID || "699c2633d7221c8891e97b42";
// The schema requires a GeoJSON point. The samples carry no coordinates, so they
// get a placeholder (their map pin is wrong until the listing is edited).
const PLACEHOLDER_GEOMETRY = { type: "Point", coordinates: [0, 0] };

function buildDocs() {
  return initData.data.map((obj) => ({
    category: "Rooms",
    ...obj,
    geometry: obj.geometry || PLACEHOLDER_GEOMETRY,
    owner: OWNER_ID,
  }));
}

async function initDB() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed in production.");
  }
  if (!process.argv.includes("--confirm")) {
    throw new Error("This deletes all listings in the target database. Re-run with --confirm.");
  }
  await mongoose.connect(MONGO_URL);
  await Listing.deleteMany({});
  await Listing.insertMany(buildDocs());
  console.log("Data was initialized");
}

if (require.main === module) {
  initDB()
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}

module.exports = { buildDocs };
