const Listing = require("./models/listing");
const Booking = require("./models/booking");
const { listingSchema,reviewSchema,bookingSchema,cancelSchema} = require("./schema.js");
const ExpressError = require("./utils/ExpressError.js");
const httpError = require("./utils/httpError");
const { isValidObjectId } = require("./utils/objectId");
const Review = require("./models/review");

module.exports.isLoggedIn = (req, res, next) => {
    if (!req.isAuthenticated()) {
        req.session.redirectUrl = req.originalUrl;
        req.flash("error", "You must be logged in to create listing!");
        return res.redirect("/login");
    }
    next();
};
module.exports.saveRedirectUrl = (req, res, next) => {
    if (req.session.redirectUrl) {
        res.locals.redirectUrl = req.session.redirectUrl;
    }
    next();
};
module.exports.isOwner = async (req, res, next) => {
    const { id } = req.params;

    if (!isValidObjectId(id)) throw httpError(404, "Listing not found.", "NOT_FOUND");
    let listing = await Listing.findById(id);
    if (!listing) throw httpError(404, "Listing not found.", "NOT_FOUND");

    if (!listing.owner.equals(req.user._id)) {
      req.flash("error", "You are not owner of this listing!");
      return res.redirect(`/listings/${id}`);
    }
  next();
};
module.exports.validateListing = (req, res, next) => {
  let { error } = listingSchema.validate(req.body);

  if (error) {
    let errMsg = error.details.map(el => el.message).join(",");
    throw new ExpressError(400, errMsg);
  } else {
    next();
  }
};
module.exports.validateReview = (req, res, next) => {
  let { error } = reviewSchema.validate(req.body);
  if (error) {
    let errMsg = error.details.map((el) => el.message).join(",");
    throw new ExpressError(400, errMsg);
  } else {
    next();
  }
};
module.exports.isReviewAuthor = async (req, res, next) => {
    const { id,reviewId } = req.params;

    if (!isValidObjectId(reviewId)) throw httpError(404, "Review not found.", "NOT_FOUND");
    let review = await Review.findById(reviewId);
    if (!review) throw httpError(404, "Review not found.", "NOT_FOUND");

    if (!review.author || !review.author.equals(req.user._id)) {
      req.flash("error", "You are not author of this review!");
      return res.redirect(`/listings/${id}`);
    }
  next();
};

function joiValidator(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, { abortEarly: false, convert: true });
    if (error) {
      throw new ExpressError(400, error.details.map((el) => el.message).join(", "));
    }
    req.body = value;
    next();
  };
}
module.exports.validateBooking = joiValidator(bookingSchema);
module.exports.validateCancel = joiValidator(cancelSchema);

// Loads the booking and allows only its guest or host. Anyone else gets 404,
// so booking ids cannot be probed. Use with wrapAsync.
module.exports.loadBookingForParty = async (req, res, next) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) throw httpError(404, "Booking not found.", "NOT_FOUND");
  const booking = await Booking.findById(id);
  if (!booking) throw httpError(404, "Booking not found.", "NOT_FOUND");
  const uid = req.user._id;
  const role = booking.guest.equals(uid) ? "guest" : booking.host.equals(uid) ? "host" : null;
  if (!role) throw httpError(404, "Booking not found.", "NOT_FOUND");
  req.booking = booking;
  req.bookingRole = role;
  res.locals.bookingRole = role;
  next();
};

// For actions only the guest may take (confirm, checkout). The host is a party,
// so it already knows the booking exists: 403 rather than 404.
module.exports.requireGuest = (req, res, next) => {
  if (req.bookingRole !== "guest") {
    return next(httpError(403, "Only the guest can do this.", "GUEST_ONLY"));
  }
  next();
};
