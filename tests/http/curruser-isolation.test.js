const { test, before, after } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const { createUser, createListing } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");

const app = db.app;
const OWNER_MARKER = "Manage your property from here";

before(db.connect);
after(db.disconnect);

test("concurrent requests never render another session's user", async () => {
  const owner = await createUser("owner_iso");
  const guest = await createUser("guest_iso");
  const listing = await createListing(owner);
  const ownerAgent = await loginAgent(app, owner);
  const guestAgent = await loginAgent(app, guest);
  const url = `/listings/${listing._id}`;

  const rounds = 25;
  const jobs = [];
  for (let i = 0; i < rounds; i++) {
    jobs.push(ownerAgent.get(url).then((r) => ({ who: "owner", r })));
    jobs.push(guestAgent.get(url).then((r) => ({ who: "guest", r })));
    jobs.push(request(app).get(url).then((r) => ({ who: "anon", r })));
  }
  const results = await Promise.all(jobs);

  for (const { who, r } of results) {
    assert.strictEqual(r.status, 200);
    const hasOwnerControls = r.text.includes(OWNER_MARKER);
    if (who === "owner") {
      assert.ok(hasOwnerControls, "owner lost owner controls");
    } else {
      assert.ok(!hasOwnerControls, `${who} saw owner controls`);
    }
    if (who === "anon") {
      assert.ok(r.text.includes("Login to Reserve"), "anonymous rendered as logged in");
    }
  }
});
