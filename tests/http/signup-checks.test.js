const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const { createUser } = require("../helpers/factories");
const { anonAgent } = require("../helpers/auth");
const userRouter = require("../../routes/user");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  userRouter.checkLimiter.reset();
});

test("live checks work with JSON + CSRF header (express.json fix)", async () => {
  await createUser("taken_name");
  const agent = await anonAgent(app);
  const yes = await agent.post("/users/check-username").send({ username: "taken_name" });
  assert.strictEqual(yes.status, 200);
  assert.strictEqual(yes.body.exists, true);
  const no = await agent.post("/users/check-username").send({ username: "free_name" });
  assert.strictEqual(no.body.exists, false);
  const email = await agent.post("/users/check-email").send({ email: "TAKEN_NAME@example.test" });
  assert.strictEqual(email.body.exists, true);
});

test("query operators are rejected (no NoSQL injection)", async () => {
  await createUser("someone");
  const agent = await anonAgent(app);
  const res = await agent.post("/users/check-username").send({ username: { $ne: null } });
  assert.strictEqual(res.status, 400);
  const res2 = await agent.post("/users/check-email").send({ email: { $gt: "" } });
  assert.strictEqual(res2.status, 400);
});

test("checks are rate-limited per IP (30 per 10 minutes)", async () => {
  const agent = await anonAgent(app);
  for (let i = 0; i < 30; i++) {
    assert.strictEqual((await agent.post("/users/check-username").send({ username: `n${i}` })).status, 200);
  }
  const limited = await agent.post("/users/check-username").send({ username: "one_more" });
  assert.strictEqual(limited.status, 429);
  assert.ok(limited.headers["retry-after"]);
});
