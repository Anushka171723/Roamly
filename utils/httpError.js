const ExpressError = require("./ExpressError");

// ExpressError with a machine-readable code (e.g. "DATES_UNAVAILABLE").
module.exports = function httpError(statusCode, message, code) {
  const err = new ExpressError(statusCode, message);
  if (code) err.code = code;
  err.expose = true;
  return err;
};
