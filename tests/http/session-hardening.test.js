const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const { createUser } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

test("session cookie is HttpOnly and SameSite=Lax (Secure only in production)", async () => {
  const res = await request(app).get("/listings");
  const cookie = (res.headers["set-cookie"] || []).find((c) => c.startsWith("connect.sid="));
  assert.ok(cookie, "session cookie set");
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  assert.doesNotMatch(cookie, /Secure/i, "not Secure outside production (plain HTTP locally)");
});

test("logout is POST-only and CSRF-protected", async () => {
  const user = await createUser();
  const agent = await loginAgent(app, user);
  const viaGet = await agent.get("/users/logout");
  assert.strictEqual(viaGet.status, 404);
  assert.match((await agent.get("/bookings")).text, /My Trips/, "still logged in after GET");

  const noToken = await agent.post("/users/logout").unset("X-CSRF-Token");
  assert.strictEqual(noToken.status, 403);
  assert.strictEqual((await agent.get("/bookings")).status, 200, "still logged in after tokenless POST");

  const ok = await agent.post("/users/logout");
  assert.strictEqual(ok.status, 302);
  const after = await agent.get("/bookings");
  assert.strictEqual(after.status, 302);
  assert.strictEqual(after.headers.location, "/login");
});

test("navbar logout is a form with a token", async () => {
  const agent = await loginAgent(app, await createUser());
  const page = await agent.get("/listings");
  assert.match(page.text, /<form method="POST" action="\/users\/logout"[\s\S]*?name="_csrf" value="[a-f0-9]{64}"/);
  assert.doesNotMatch(page.text, /href="\/users\/logout"/);
});
