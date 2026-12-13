const mongoose = require("mongoose");
const Schema = mongoose.Schema;

// One entry per (user, listing); the unique index makes "add" idempotent.
const wishlistSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true },
  listing: { type: Schema.Types.ObjectId, ref: "Listing", required: true },
  createdAt: { type: Date, default: Date.now },
});

wishlistSchema.index({ user: 1, listing: 1 }, { unique: true });
wishlistSchema.index({ listing: 1 });

module.exports = mongoose.model("Wishlist", wishlistSchema);
