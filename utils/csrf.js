// Synchronizer-token CSRF protection (no extra dependency).
// - One random token per session, exposed to views as res.locals.csrfToken.
// - Every unsafe request (POST/PUT/PATCH/DELETE, including method-override)
//   must send it as the _csrf form field, the X-CSRF-Token header, or (for
//   multipart forms, whose body is parsed later by multer) the _csrf query param.
// - Exempt paths are authenticated another way (Razorpay webhook signature).
const crypto = require("crypto");

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const EXEMPT_PATHS = ["/webhooks/razorpay"];

function tokenFor(req) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  return req.session.csrfToken;
}

function sameToken(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function csrfProtection(req, res, next) {
  if (EXEMPT_PATHS.includes(req.path)) return next();
  const expected = tokenFor(req);
  res.locals.csrfToken = expected;
  if (SAFE_METHODS.has(req.method)) return next();
  const sent =
    (req.body && typeof req.body._csrf === "string" && req.body._csrf) ||
    req.get("x-csrf-token") ||
    (typeof req.query._csrf === "string" && req.query._csrf);
  if (sameToken(sent, expected)) return next();
  const err = new Error("Your session form token is missing or expired. Please reload the page and try again.");
  err.statusCode = 403;
  err.code = "CSRF";
  return next(err);
}

// After login, passport regenerates the session; make sure a token exists for the next page.
module.exports = { csrfProtection, tokenFor, EXEMPT_PATHS };
