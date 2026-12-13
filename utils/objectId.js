const mongoose = require("mongoose");

// Strict check: 24 hex chars only (mongoose.isValidObjectId also accepts 12-char strings).
module.exports.isValidObjectId = (value) =>
  typeof value === "string" ? /^[a-f0-9]{24}$/i.test(value) : value instanceof mongoose.Types.ObjectId;
