// Test environment. Must be required before ../../app.js.
// No real secrets: tests never read .env (app.js skips dotenv when NODE_ENV=test).
process.env.NODE_ENV = "test";
process.env.SECRET = "test-only-session-secret";
process.env.MAP_TOKEN = "";
process.env.CLOUD_NAME = "test";
process.env.CLOUD_API_KEY = "test";
process.env.CLOUD_API_SECRET = "test";
delete process.env.ATLASDB_URL;
