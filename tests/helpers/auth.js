const request = require("supertest");

// Returns a supertest agent that carries the logged-in session cookie.
async function loginAgent(app, user) {
  const agent = request.agent(app);
  const res = await agent
    .post("/users/login")
    .type("form")
    .send({ username: user.username, password: user.plainPassword });
  if (res.status !== 302 || res.headers.location === "/login") {
    throw new Error(`login failed for ${user.username}: ${res.status} ${res.headers.location}`);
  }
  return agent;
}

module.exports = { loginAgent };
