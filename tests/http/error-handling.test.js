const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const request = require("supertest");
const db = require("../helpers/db");
const { createUser } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Listing = require("../../models/listing");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

test("missing or malformed listing ids are 404 everywhere, never a hang or a 500", async () => {
  const agent = await loginAgent(app, await createUser());
  const missing = "000000000000000000000000";
  const checks = [
    agent.get(`/listings/${missing}/edit`),
    agent.post(`/listings/${missing}?_method=PUT`).type("form").send({}),
    agent.post(`/listings/${missing}?_method=DELETE`),
    agent.get("/listings/not-an-id"),
    agent.get("/listings/not-an-id/edit"),
  ];
  for (const res of await Promise.all(checks)) {
    assert.strictEqual(res.status, 404, `${res.req.method} ${res.req.path}`);
  }
});

test("unknown routes render the error page with 404", async () => {
  const res = await request(app).get("/definitely/not/here");
  assert.strictEqual(res.status, 404);
  assert.match(res.text, /data-status="404"/);
  assert.match(res.text, /<nav/, "rendered inside the normal layout");
});

test("a database error in middleware becomes a 500 with a generic message", async () => {
  const user = await createUser();
  const agent = await loginAgent(app, user);
  const original = Listing.exists;
  Listing.exists = () => Promise.reject(new Error("db exploded: secret internals"));
  try {
    const res = await agent.get("/listings");
    assert.strictEqual(res.status, 500);
    assert.match(res.text, /Something went wrong/);
    assert.doesNotMatch(res.text, /secret internals/);
  } finally {
    Listing.exists = original;
  }
  void mongoose;
});
