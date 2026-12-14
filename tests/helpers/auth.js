const request = require("supertest");

// Reads the per-session CSRF token from a rendered page (<meta name="csrf-token">).
async function csrfTokenOf(agent, url = "/listings") {
  const res = await agent.get(url);
  const m = /<meta name="csrf-token" content="([a-f0-9]+)"/.exec(res.text);
  if (!m) throw new Error(`no CSRF token on ${url} (status ${res.status})`);
  return m[1];
}

// A supertest agent that carries the session cookie and sends the session's
// CSRF token on every request (X-CSRF-Token), like the real forms do.
async function withCsrf(agent) {
  agent.set("X-CSRF-Token", await csrfTokenOf(agent));
  return agent;
}

// Anonymous visitor with a valid session + CSRF token.
async function anonAgent(app) {
  return withCsrf(request.agent(app));
}

// Logged-in agent. The login form itself is CSRF-protected; passport then
// regenerates the session, so the token is fetched again after login.
async function loginAgent(app, user) {
  const agent = request.agent(app);
  const loginToken = await csrfTokenOf(agent, "/users/login");
  const res = await agent
    .post("/users/login")
    .type("form")
    .send({ username: user.username, password: user.plainPassword, _csrf: loginToken });
  if (res.status !== 302 || res.headers.location === "/login") {
    throw new Error(`login failed for ${user.username}: ${res.status} ${res.headers.location}`);
  }
  return withCsrf(agent);
}

module.exports = { loginAgent, anonAgent, csrfTokenOf, withCsrf };
