const mongoose = require("mongoose");
const Schema = mongoose.Schema;
const Review=require("./review.js");
require("./wishlist.js"); // registered for the delete cascade below
const { isAllowedTimezone } = require("../config/timezones");
const config = require("../config/booking");

const intPaise = {
  validator: (v) => v === undefined || v === null || Number.isSafeInteger(v),
  message: "{PATH} must be an integer number of paise",
};

const seasonalRuleSchema = new Schema(
  {
    label: { type: String, maxLength: 60 },
    start: { type: String, required: true }, // YYYY-MM-DD, inclusive
    end: { type: String, required: true }, // YYYY-MM-DD, exclusive
    multiplierBps: { type: Number, required: true, min: 5000, max: 30000 },
  },
  { _id: false }
);

const pricingSchema = new Schema(
  {
    nightlyPaise: { type: Number, min: 0, max: config.MAX_NIGHTLY_PAISE, validate: intPaise },
    // Unset means "never configured": pricing falls back to the legacy 10% of nightly.
    cleaningFeePaise: { type: Number, min: 0, max: config.MAX_NIGHTLY_PAISE, validate: intPaise },
    weekendMultiplierBps: { type: Number, min: 5000, max: 30000, default: config.DEFAULT_WEEKEND_MULTIPLIER_BPS },
    weeklyDiscountBps: { type: Number, min: 0, max: 5000, default: config.DEFAULT_WEEKLY_DISCOUNT_BPS },
    monthlyDiscountBps: { type: Number, min: 0, max: 7000, default: config.DEFAULT_MONTHLY_DISCOUNT_BPS },
    seasonalRules: { type: [seasonalRuleSchema], default: [] },
  },
  { _id: false }
);

const listingSchema = new Schema({
  title: {
    type: String,
    required: true,
  },
  description:String,
  
  image: {
    url:String,
    filename:String,
    },
    

  // Legacy rupee price. New code writes pricing.nightlyPaise and never reads this
  // directly; use utils/listingPricing.nightlyPaiseOf(listing).
  price:Number,
  pricing: { type: pricingSchema, default: () => ({}) },
  timezone: {
    type: String,
    default: config.DEFAULT_TIMEZONE,
    validate: { validator: isAllowedTimezone, message: "Invalid timezone" },
  },
  maxGuests: { type: Number, min: 1, max: 16, default: config.DEFAULT_MAX_GUESTS },
  location:String,
  country:String,
  category: {
    type: String,
    enum: [
      "Trending",
      "Rooms",
      "Iconic City",
      "Mountain",
      "Castles",
      "Amazing Pools",
      "Camping",
      "Farms",
      "Arctic",
      "Domes",
      "Boats",
    ],
    default: "Trending",
  },
  reviews:[
    {
      type:Schema.Types.ObjectId,
      ref:"Review",
    }
  ],
  owner:{
    type:Schema.Types.ObjectId,
    ref:"User",
    required:true

  },
  geometry:{
    type: {
      type: String, 
      enum: ['Point'], 
      required: true
    },
  coordinates:{
    type:[Number],
    required:true
  }
}
});

listingSchema.index({ "pricing.nightlyPaise": 1 });

// Defence in depth: seasonal rules must not overlap ([start, end) ranges).
listingSchema.pre("validate", function (next) {
  const rules = (this.pricing && this.pricing.seasonalRules) || [];
  const sorted = [...rules].sort((a, b) => (a.start < b.start ? -1 : 1));
  for (let i = 0; i < sorted.length; i++) {
    if (!(sorted[i].end > sorted[i].start)) return next(new Error("Seasonal rule end must be after start"));
    if (i > 0 && sorted[i].start < sorted[i - 1].end) return next(new Error("Seasonal rules must not overlap"));
  }
  next();
});

listingSchema.post("findOneAndDelete",async (listings)=>{
  if(listings){
    await Review.deleteMany({_id:{$in:listings.reviews}});
    await mongoose.model("Wishlist").deleteMany({ listing: listings._id });
  }
})
const Listing = mongoose.model("Listing", listingSchema);
module.exports = Listing;
