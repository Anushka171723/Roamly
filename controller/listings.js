const Listing = require("../models/listing");
const mbxGeocoding = require("@mapbox/mapbox-sdk/services/geocoding");

const mapToken = (process.env.MAP_TOKEN || "").trim();
let geocodingClient = null;

try {
  if (mapToken) {
    geocodingClient = mbxGeocoding({ accessToken: mapToken });
  } else {
    console.error("MAP_TOKEN is missing. Geocoding features are disabled.");
  }
} catch (err) {
  console.error("Invalid MAP_TOKEN. Geocoding features are disabled:", err.message);
}

function getGeocodingClient() {
  if (!geocodingClient) {
    throw new Error("MAP_TOKEN is missing or invalid in environment variables.");
  }
  return geocodingClient;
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

module.exports.index = async (req, res) => {
  const selectedCountry = (req.query.country || "").trim();
  const selectedCategory = (req.query.category || "").trim();
  const countryFilters = {};
  const filters = {};

  if (selectedCountry) {
    countryFilters.country = new RegExp(`^${escapeRegex(selectedCountry)}$`, "i");
  }
  if (selectedCategory) {
    filters.category = new RegExp(`^${escapeRegex(selectedCategory)}$`, "i");
  }

  let allListings = await Listing.find({
    ...countryFilters,
    ...filters,
  });

  // Backward-compatible fallback for older listings that may not have categories yet.
  if (selectedCategory && allListings.length === 0) {
    const terms = categorySearchTerms[selectedCategory] || [selectedCategory];
    const keywordRegex = new RegExp(
      terms.map((term) => escapeRegex(term)).join("|"),
      "i"
    );

    allListings = await Listing.find({
      ...countryFilters,
      $or: [
        { title: keywordRegex },
        { description: keywordRegex },
        { location: keywordRegex },
      ],
    });
  }

  const countries = await Listing.distinct("country");
  countries.sort((a, b) => a.localeCompare(b));

  res.render("listings/index.ejs", {
    allListings,
    countries,
    selectedCountry,
    selectedCategory,
  });
};

module.exports.renderNewForm = (req, res) => {
  res.render("listings/new.ejs");
};

// My Listings (for hosts)
module.exports.myListings = async (req, res) => {
  const myListings = await Listing.find({ owner: req.user._id }).sort({ createdAt: -1 });
  const Booking = require("../models/booking");
  
  // Get booking stats for each listing
  const listingsWithStats = await Promise.all(
    myListings.map(async (listing) => {
      const bookingCount = await Booking.countDocuments({
        listing: listing._id,
        status: { $in: ["confirmed", "completed"] }
      });
      const totalRevenue = await Booking.aggregate([
        {
          $match: {
            listing: listing._id,
            status: { $in: ["confirmed", "completed"] }
          }
        },
        {
          $group: {
            _id: null,
            total: { $sum: "$totalPrice" }
          }
        }
      ]);
      
      return {
        ...listing.toObject(),
        bookingCount,
        totalRevenue: totalRevenue[0]?.total || 0
      };
    })
  );
  
  res.render("listings/mylistings.ejs", { myListings: listingsWithStats });
};

module.exports.showListing = async (req, res) => {
  const { id } = req.params;
  const Booking = require("../models/booking");

  const listing = await Listing.findById(id)
    .populate({
      path: "reviews",
      populate: { path: "author" },
    })
    .populate("owner");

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

  res.render("listings/show.ejs", { listing, bookingCount });
};



// ✅ CREATE LISTING
module.exports.createListings = async (req, res) => {

  const client = getGeocodingClient();
  let response = await client.forwardGeocode({
    query: req.body.listing.location,
    limit: 1,
  }).send();

  let url = req.file.path;
  let filename = req.file.filename;

  const newListing = new Listing(req.body.listing);
  newListing.owner = req.user._id;
  newListing.image = { url, filename };
  newListing.geometry = response.body.features[0].geometry;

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

  let originalImageUrl = listing.image.url.replace("/upload", "/upload/w_250");

  res.render("listings/edit.ejs", { listing, originalImageUrl });
};



// ✅ UPDATE LISTING (WITH GEOCODING FIX)
module.exports.updateListing = async (req, res) => {
  const { id } = req.params;

  let listing = await Listing.findById(id);

  if (!listing.owner.equals(req.user._id)) {
    req.flash("error", "You don't have permission!");
    return res.redirect(`/listings/${id}`);
  }

  // Update basic fields
  listing.set(req.body.listing);

  // 🔥 If location changed → update geometry
  if (req.body.listing.location) {
    const client = getGeocodingClient();
    let response = await client.forwardGeocode({
      query: req.body.listing.location,
      limit: 1,
    }).send();

    listing.geometry = response.body.features[0].geometry;
  }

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



// ✅ DELETE
module.exports.destroyListing = async (req, res) => {
  await Listing.findByIdAndDelete(req.params.id);
  req.flash("success", "Listing Deleted!");
  res.redirect("/listings");
};
