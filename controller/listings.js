const Listing = require("../models/listing");
const { resolveLocation } = require("../services/locationResolver");
const { hasRealLocation } = require("../utils/geo");
const { cloudinary } = require("../cloudConfig");
const ExpressError = require("../utils/ExpressError");
const { rupeesToPaise } = require("../utils/money");
const { pricingSettingsFromForm } = require("../utils/pricingSettings");
const crypto = require("crypto");
const bookingConfig = require("../config/booking");
const { todayInTz, addDays } = require("../utils/dates");
const { timezoneOf } = require("../utils/listingPricing");

// Converts the rupee form fields into the stored shape (integer paise).
function applyListingForm(listing, form) {
  const { price, maxGuests, timezone, pricing: pricingForm, ...rest } = form;
  listing.set(rest);
  for (const [path, value] of Object.entries(pricingSettingsFromForm(pricingForm))) listing.set(path, value);
  const nightlyPaise = rupeesToPaise(price);
  if (nightlyPaise === null) throw new ExpressError(400, "Invalid price");
  listing.set("pricing.nightlyPaise", nightlyPaise);
  listing.price = undefined; // legacy rupee field; paise is the only source of truth now
  if (maxGuests !== undefined && maxGuests !== "") listing.maxGuests = Number(maxGuests);
  if (timezone) listing.timezone = timezone;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const categorySearchTerms = {
  Trending: ["trending", "popular"],
  Rooms: ["room", "apartment", "loft", "penthouse"],
  "Iconic City": ["city", "downtown", "urban", "tokyo", "new york", "miami"],
  Mountain: ["mountain", "alps", "aspen", "banff", "hills"],
  Castles: ["castle", "villa", "palace", "fort"],
  "Amazing Pools": ["pool", "infinity", "beachfront", "villa"],
  Camping: ["camp", "cabin", "tent", "outdoor"],
  Farms: ["farm", "cottage", "countryside", "ranch"],
  Arctic: ["arctic", "snow", "ice", "northern"],
  Domes: ["dome", "igloo", "glamping"],
  Boats: ["boat", "lake", "yacht", "houseboat", "canal"],
};

const SEARCH_PAGE_SIZE = 24;
const SEARCH_MAX_RANGE_DAYS = 90;

// Builds the Mongo conditions for the price / guests / dates filters.
async function searchConditions(q) {
  const { daysBetween } = require("../utils/dates");
  const and = [];
  const minPaise = q.minPrice ? rupeesToPaise(q.minPrice) : null;
  const maxPaise = q.maxPrice ? rupeesToPaise(q.maxPrice) : null;
  if (minPaise !== null && maxPaise !== null && minPaise > maxPaise) {
    throw new ExpressError(400, "Min price must not be more than max price");
  }
  if (minPaise !== null || maxPaise !== null) {
    const paiseRange = {};
    const rupeeRange = {};
    if (minPaise !== null) { paiseRange.$gte = minPaise; rupeeRange.$gte = minPaise / 100; }
    if (maxPaise !== null) { paiseRange.$lte = maxPaise; rupeeRange.$lte = maxPaise / 100; }
    // legacy listings without a paise price are matched on the old rupee field
    and.push({ $or: [{ "pricing.nightlyPaise": paiseRange }, { "pricing.nightlyPaise": { $exists: false }, price: rupeeRange }] });
  }
  if (q.guests) {
    const g = Number(q.guests);
    const legacy = g <= bookingConfig.DEFAULT_MAX_GUESTS ? [{ maxGuests: { $exists: false } }] : [];
    and.push({ $or: [{ maxGuests: { $gte: g } }, ...legacy] });
  }
  if (q.checkIn || q.checkOut) {
    if (!q.checkIn || !q.checkOut) throw new ExpressError(400, "Give both check-in and check-out to search by dates");
    const { isValidDateStr } = require("../utils/dates");
    if (!isValidDateStr(q.checkIn) || !isValidDateStr(q.checkOut) || q.checkOut <= q.checkIn) {
      throw new ExpressError(400, "Check-out must be a real date after check-in");
    }
    if (daysBetween(q.checkIn, q.checkOut) > SEARCH_MAX_RANGE_DAYS) {
      throw new ExpressError(400, `Date searches are limited to ${SEARCH_MAX_RANGE_DAYS} nights`);
    }
    const bookingSvc = require("../services/bookings");
    const BookingNight = require("../models/bookingNight");
    await bookingSvc.expireDueHoldsInRange(q.checkIn, q.checkOut); // lazy expiry on availability checks
    const booked = await BookingNight.distinct("listing", { night: { $gte: q.checkIn, $lt: q.checkOut } });
    if (booked.length) and.push({ _id: { $nin: booked } });
  }
  return and;
}

module.exports.index = async (req, res) => {
  const { searchQuerySchema } = require("../schema");
  const { error, value: q } = searchQuerySchema.validate(req.query, { abortEarly: true, convert: true });
  if (error) {
    req.flash("error", error.details[0].message.replace(/"/g, ""));
    return res.redirect("/listings");
  }
  const selectedCountry = (q.country || "").trim();
  const selectedCategory = (q.category || "").trim();
  const countryFilters = {};
  const filters = {};

  if (selectedCountry) {
    countryFilters.country = new RegExp(`^${escapeRegex(selectedCountry)}$`, "i");
  }
  if (selectedCategory) {
    filters.category = new RegExp(`^${escapeRegex(selectedCategory)}$`, "i");
  }

  let extra;
  try {
    extra = await searchConditions(q);
  } catch (err) {
    if (err.statusCode !== 400) throw err;
    req.flash("error", err.message);
    return res.redirect("/listings");
  }
  const withExtra = (base) => (extra.length ? { ...base, $and: extra } : base);
  const page = Number(q.page) || 1;

  let query = withExtra({ ...countryFilters, ...filters });
  let total = await Listing.countDocuments(query);

  // Backward-compatible fallback for older listings that may not have categories yet.
  if (selectedCategory && total === 0) {
    const terms = categorySearchTerms[selectedCategory] || [selectedCategory];
    const keywordRegex = new RegExp(
      terms.map((term) => escapeRegex(term)).join("|"),
      "i"
    );
    query = withExtra({
      ...countryFilters,
      $or: [
        { title: keywordRegex },
        { description: keywordRegex },
        { location: keywordRegex },
      ],
    });
    total = await Listing.countDocuments(query);
  }

  const allListings = await Listing.find(query)
    .sort({ _id: -1 })
    .skip((page - 1) * SEARCH_PAGE_SIZE)
    .limit(SEARCH_PAGE_SIZE);

  const countries = await Listing.distinct("country");
  countries.sort((a, b) => a.localeCompare(b));

  const search = {
    country: selectedCountry,
    category: selectedCategory,
    minPrice: q.minPrice || "",
    maxPrice: q.maxPrice || "",
    guests: q.guests || "",
    checkIn: q.checkIn || "",
    checkOut: q.checkOut || "",
  };
  const pageQuery = (p) =>
    new URLSearchParams(Object.entries({ ...search, page: String(p) }).filter(([, v]) => v !== "")).toString();

  res.render("listings/index.ejs", {
    allListings,
    countries,
    selectedCountry,
    selectedCategory,
    search,
    page,
    totalPages: Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE)),
    total,
    pageQuery,
  });
};

module.exports.renderNewForm = (req, res) => {
  res.render("listings/new.ejs", { values: {} });
};

// Re-renders a listing form with the host's input and a clear message (HTTP 422).
// The image was already uploaded by multer, so it is removed again (best effort).
async function rejectForm(res, view, file, err, locals) {
  if (file && file.filename && cloudinary && cloudinary.uploader) {
    try {
      await cloudinary.uploader.destroy(file.filename);
    } catch (e) {
      console.error("Could not remove the rejected upload:", e.message);
    }
  }
  return res.status(422).render(view, { ...locals, error: [err.message] });
}

// My Listings (for hosts)
module.exports.myListings = async (req, res) => {
  const myListings = await Listing.find({ owner: req.user._id }).sort({ _id: -1 });
  const bookingSvc = require("../services/bookings");
  await bookingSvc.completeDueBookings({ host: req.user._id });

  // One aggregation for all listings (no per-listing queries). Earnings in paise.
  const stats = await bookingSvc.listingStatsForHost(req.user._id);
  const listingsWithStats = myListings.map((listing) => {
    const s = stats.get(String(listing._id));
    return {
      ...listing.toObject(),
      bookingCount: s ? s.bookingCount : 0,
      earningsPaise: s ? s.earningsPaise : 0,
    };
  });
  
  res.render("listings/mylistings.ejs", { myListings: listingsWithStats });
};

module.exports.showListing = async (req, res) => {
  const { id } = req.params;
  const Booking = require("../models/booking");
  if (!require("../utils/objectId").isValidObjectId(id)) {
    throw new ExpressError(404, "Listing not found.");
  }

  // Populate usernames only: emails of hosts and reviewers never reach the page.
  const listing = await Listing.findById(id)
    .populate({
      path: "reviews",
      populate: { path: "author", select: "username" },
    })
    .populate("owner", "username");

  if (!listing) {
    req.flash("error", "Listing does not exist!");
    return res.redirect("/listings");
  }
  
  // Get booking count for this listing
  let bookingCount = 0;
  if (req.user && listing.owner && listing.owner._id.equals(req.user._id)) {
    bookingCount = await Booking.countDocuments({
      listing: id,
      status: { $in: ["confirmed", "completed"] }
    });
  }

  // Booking form: date bounds in the listing timezone and a fresh idempotency key.
  const today = todayInTz(timezoneOf(listing));
  const bookingWindow = {
    minCheckIn: today,
    maxCheckIn: addDays(today, bookingConfig.MAX_ADVANCE_DAYS),
    minCheckOut: addDays(today, 1),
  };
  const idempotencyKey = crypto.randomUUID();

  // Wishlist state and review eligibility (reviews only after a completed stay).
  let inWishlist = false;
  let canReview = false;
  if (req.user) {
    const Wishlist = require("../models/wishlist");
    const { findEligibleBooking } = require("../services/reviewEligibility");
    inWishlist = Boolean(await Wishlist.exists({ user: req.user._id, listing: listing._id }));
    canReview = Boolean(await findEligibleBooking(req.user._id, listing._id));
  }

  res.render("listings/show.ejs", { listing, bookingCount, bookingWindow, idempotencyKey, inWishlist, canReview });
};



// GET /listings/:id/availability?from&to  (advisory only; the booking guarantee
// is the unique night index). Expires due holds in the range first (lazy expiry).
module.exports.availability = async (req, res) => {
  const bookingSvc = require("../services/bookings");
  const BookingNight = require("../models/bookingNight");
  const { isValidDateStr, daysBetween } = require("../utils/dates");
  const listing = await bookingSvc.loadListing(req.params.id);
  const tz = timezoneOf(listing);
  const from = req.query.from || todayInTz(tz);
  const to = req.query.to || addDays(from, 90);
  if (!isValidDateStr(from) || !isValidDateStr(to) || to <= from) {
    throw new ExpressError(400, "from and to must be YYYY-MM-DD dates with to after from");
  }
  if (daysBetween(from, to) > bookingConfig.AVAILABILITY_MAX_DAYS) {
    throw new ExpressError(400, `Range is limited to ${bookingConfig.AVAILABILITY_MAX_DAYS} days`);
  }
  await bookingSvc.expireDueHoldsInRange(from, to, [listing._id]);
  const nights = await BookingNight.find({ listing: listing._id, night: { $gte: from, $lt: to } }, { night: 1 })
    .sort({ night: 1 })
    .lean();
  res.json({
    listingId: String(listing._id),
    timezone: tz,
    from,
    to,
    bookedNights: nights.map((n) => n.night),
    advisory: true,
  });
};

// GET /listings/:id/quote?checkIn&checkOut&guests: same pricing function as booking creation.
module.exports.quote = async (req, res) => {
  const bookingSvc = require("../services/bookings");
  const pricing = require("../services/pricing");
  const listing = await bookingSvc.loadListing(req.params.id);
  const { checkIn, checkOut } = req.query;
  const guests = req.query.guests || "1";
  bookingSvc.validateStay(listing, { checkIn, checkOut, guests });
  res.json({ quote: pricing.quote(listing, checkIn, checkOut) });
};

// ✅ CREATE LISTING
module.exports.createListings = async (req, res) => {

  if (!req.file) throw new ExpressError(400, "Please upload an image for the listing");
  let geometry;
  try {
    geometry = await resolveLocation(req.body.listing);
  } catch (err) {
    if (err.statusCode !== 422) throw err;
    return rejectForm(res, "listings/new.ejs", req.file, err, { values: req.body.listing });
  }

  let url = req.file.path;
  let filename = req.file.filename;

  const newListing = new Listing();
  applyListingForm(newListing, req.body.listing);
  newListing.owner = req.user._id;
  newListing.image = { url, filename };
  newListing.geometry = geometry;

  await newListing.save();

  req.flash("success", "New Listing Created!");
  res.redirect("/listings");
};



// ✅ EDIT FORM
module.exports.renderEditForm = async (req, res) => {
  const listing = await Listing.findById(req.params.id);

  if (!listing) {
    req.flash("error", "Listing does not exist!");
    return res.redirect("/listings");
  }

  let originalImageUrl = ((listing.image && listing.image.url) || "").replace("/upload", "/upload/w_250");

  res.render("listings/edit.ejs", { listing, originalImageUrl, values: {} });
};



// ✅ UPDATE LISTING (WITH GEOCODING FIX)
module.exports.updateListing = async (req, res) => {
  const { id } = req.params;

  let listing = await Listing.findById(id);

  if (!listing.owner.equals(req.user._id)) {
    req.flash("error", "You don't have permission!");
    return res.redirect(`/listings/${id}`);
  }

  // Re-resolve when the place changed, or when the stored point is missing or the [0, 0] placeholder.
  const form = req.body.listing;
  const placeChanged = form.location !== listing.location || form.country !== listing.country;
  let geometry = listing.geometry;
  if (placeChanged || !hasRealLocation(listing.geometry)) {
    try {
      geometry = await resolveLocation(form);
    } catch (err) {
      if (err.statusCode !== 422) throw err;
      const originalImageUrl = ((listing.image && listing.image.url) || "").replace("/upload", "/upload/w_250");
      return rejectForm(res, "listings/edit.ejs", req.file, err, { listing, originalImageUrl, values: form });
    }
  }

  // Update basic fields (price arrives in rupees, stored as paise)
  applyListingForm(listing, form);
  listing.geometry = geometry;

  // Update image if new uploaded
  if (typeof req.file !== "undefined") {
    let url = req.file.path;
    let filename = req.file.filename;
    listing.image = { url, filename };
  }

  await listing.save();

  req.flash("success", "Listing Updated!");
  res.redirect(`/listings/${id}`);
};



// ✅ DELETE (refused while guests hold or have confirmed future stays)
module.exports.destroyListing = async (req, res) => {
  const Booking = require("../models/booking");
  const bookingSvc = require("../services/bookings");
  const listing = await Listing.findById(req.params.id);
  if (listing) {
    await bookingSvc.expireDueHolds({ listing: listing._id }); // lazy expiry
    const today = todayInTz(timezoneOf(listing));
    const active = await Booking.exists({
      listing: listing._id,
      status: { $in: ["pending_hold", "confirmed"] },
      checkOut: { $gt: today },
    });
    if (active) {
      req.flash("error", "This listing has upcoming bookings. Cancel them before deleting the listing.");
      return res.redirect(`/listings/${listing._id}`);
    }
  }
  await Listing.findByIdAndDelete(req.params.id);
  req.flash("success", "Listing Deleted!");
  res.redirect("/listings");
};
