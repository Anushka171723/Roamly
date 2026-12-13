const Wishlist = require("../models/wishlist");
const Listing = require("../models/listing");
const httpError = require("../utils/httpError");
const { isValidObjectId } = require("../utils/objectId");

function safeBack(req, fallback) {
  const back = req.body && req.body.returnTo;
  return typeof back === "string" && back.startsWith("/") && !back.startsWith("//") ? back : fallback;
}

// GET /wishlist
module.exports.index = async (req, res) => {
  const entries = await Wishlist.find({ user: req.user._id }).sort({ createdAt: -1 }).populate("listing");
  res.render("wishlist/index", { listings: entries.map((e) => e.listing).filter(Boolean) });
};

// POST /wishlist/:listingId (idempotent)
module.exports.add = async (req, res) => {
  const { listingId } = req.params;
  if (!isValidObjectId(listingId) || !(await Listing.exists({ _id: listingId }))) {
    throw httpError(404, "Listing not found.", "NOT_FOUND");
  }
  await Wishlist.updateOne(
    { user: req.user._id, listing: listingId },
    { $setOnInsert: { createdAt: new Date() } },
    { upsert: true }
  ).catch((err) => {
    if (err.code !== 11000) throw err; // concurrent add: already there
  });
  req.flash("success", "Saved to your wishlist.");
  res.redirect(303, safeBack(req, `/listings/${listingId}`));
};

// DELETE /wishlist/:listingId
module.exports.remove = async (req, res) => {
  const { listingId } = req.params;
  if (!isValidObjectId(listingId)) throw httpError(404, "Listing not found.", "NOT_FOUND");
  await Wishlist.deleteOne({ user: req.user._id, listing: listingId });
  req.flash("success", "Removed from your wishlist.");
  res.redirect(303, safeBack(req, "/wishlist"));
};
