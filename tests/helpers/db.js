require("./env");
require("./stubs");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");
// Load the app (and so every model) before connecting, so the session store's
// "connected" listener is registered and Model.init() below sees all models.
const app = require("../../app");

let server = null;

// Start an isolated in-memory MongoDB and connect mongoose to it.
async function connect() {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri(), { dbName: "roamly_test" });
  // Build declared indexes (unique indexes are part of the booking guarantee).
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}

async function clear() {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(
    collections
      .filter((c) => c.collectionName !== "sessions")
      .map((c) => c.deleteMany({}))
  );
}

async function disconnect() {
  await mongoose.disconnect();
  if (server) await server.stop();
  server = null;
}

module.exports = { app, connect, clear, disconnect };
