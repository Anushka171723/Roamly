const Listing = require("../models/listing");
const Review = require("../models/review");
const httpError = require("../utils/httpError");
const { isValidObjectId } = require("../utils/objectId");
const { findEligibleBooking } = require("../services/reviewEligibility");

// POST /listings/:id/reviews (only after a completed stay; one review per booking)
module.exports.createReview = async (req, res) => {
    const { id } = req.params;
    if (!isValidObjectId(id)) throw httpError(404, "Listing not found.", "NOT_FOUND");
    const listing = await Listing.findById(id);
    if (!listing) throw httpError(404, "Listing not found.", "NOT_FOUND");

    const booking = await findEligibleBooking(req.user._id, listing._id);
    if (!booking) {
        throw httpError(403, "You can review this place after you complete a stay here.", "NOT_ELIGIBLE");
    }

    const newReview = new Review({
        ...req.body.review,
        author: req.user._id,
        listing: listing._id,
        booking: booking._id,
    });
    try {
        await newReview.save();
    } catch (err) {
        if (err.code === 11000) {
            throw httpError(403, "You have already reviewed this stay.", "ALREADY_REVIEWED");
        }
        throw err;
    }
    await Listing.updateOne({ _id: listing._id }, { $push: { reviews: newReview._id } });

    req.flash("success", "New Review Created!");
    res.redirect(`/listings/${listing._id}`);
};

module.exports.destroyReview = async (req, res) => {
    let { id, reviewId } = req.params;

    await Listing.findByIdAndUpdate(id, {
        $pull: { reviews: reviewId }
    });

    await Review.findByIdAndDelete(reviewId);

    req.flash("success", "Review Deleted!");
    res.redirect(`/listings/${id}`);
};
