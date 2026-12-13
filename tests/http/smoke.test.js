const { test, before, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const db = require("../helpers/db");

test("importing app.js has no side effects (no DB connection, no listen)", () => {
  const root = path.join(__dirname, "..", "..");
  const script = `
    const mongoose = require("mongoose");
    const app = require("./app.js");
    if (typeof app.handle !== "function") { console.log("NOT_APP"); process.exit(2); }
    console.log("READY_STATE=" + mongoose.connection.readyState);
  `;
  const env = { ...process.env, NODE_ENV: "test", SECRET: "x" };
  delete env.ATLASDB_URL;
  const result = spawnSync(process.execPath, ["-e", script], {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 20000,
  });
  // If import opened a connection or a server, the process would not exit by itself.
  assert.strictEqual(result.error, undefined, "child process timed out or failed");
  assert.strictEqual(result.status, 0, result.stderr);
  assert.match(result.stdout, /READY_STATE=0/);
});

const request = require("supertest");
const app = db.app;
before(db.connect);
after(db.disconnect);

test("GET / redirects to /listings", async () => {
  const res = await request(app).get("/");
  assert.strictEqual(res.status, 302);
  assert.strictEqual(res.headers.location, "/listings");
});

test("GET /listings renders for anonymous users", async () => {
  const res = await request(app).get("/listings");
  assert.strictEqual(res.status, 200);
  assert.match(res.text, /Login/);
});

test("a logged-in agent sees the logout link", async () => {
  const { createUser } = require("../helpers/factories");
  const { loginAgent } = require("../helpers/auth");
  const user = await createUser();
  const agent = await loginAgent(app, user);
  const res = await agent.get("/listings");
  assert.strictEqual(res.status, 200);
  assert.match(res.text, /Logout/);
});
