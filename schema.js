const Joi = require("joi");
const { NAMES: COUNTRY_NAMES } = require("./config/countries");
const { TIMEZONES } = require("./config/timezones");

module.exports.listingSchema = Joi.object({
  listing: Joi.object({
    title: Joi.string().required(),
    description: Joi.string().required(),
    location: Joi.string().required(),
    country: Joi.string().valid(...COUNTRY_NAMES).required().messages({ "any.only": "Please choose a country from the list." }),
    category: Joi.string()
      .valid(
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
        "Boats"
      )
      .required(),
    // Rupees with at most 2 decimals; converted to integer paise in the controller.
    price: Joi.string()
      .trim()
      .pattern(/^\d{1,6}(\.\d{1,2})?$/)
      .required()
      .messages({ "string.pattern.base": "Price must be a rupee amount with at most 2 decimals (max 999999.99)" }),
    maxGuests: Joi.number().integer().min(1).max(16),
    timezone: Joi.string().valid(...TIMEZONES).messages({ "any.only": "Please choose a timezone from the list." }),
    image: Joi.string().allow("", null),
    // Host pricing settings (edit form). Percentages are whole numbers.
    pricing: Joi.object({
      cleaningFee: Joi.string()
        .trim()
        .allow("")
        .pattern(/^\d{1,6}(\.\d{1,2})?$/)
        .messages({ "string.pattern.base": "Cleaning fee must be a rupee amount with at most 2 decimals" }),
      weekendMultiplierPercent: Joi.number().integer().min(50).max(300).allow(""),
      weeklyDiscountPercent: Joi.number().integer().min(0).max(50).allow(""),
      monthlyDiscountPercent: Joi.number().integer().min(0).max(70).allow(""),
      seasonal: Joi.array()
        .max(5)
        .items(
          Joi.object({
            label: Joi.string().trim().allow("").max(60),
            start: Joi.string().allow("").pattern(/^\d{4}-\d{2}-\d{2}$/),
            end: Joi.string().allow("").pattern(/^\d{4}-\d{2}-\d{2}$/),
            multiplierPercent: Joi.number().integer().min(50).max(300).allow(""),
          })
        ),
    }),
  }).required(),
  _csrf: Joi.string().allow(""),
});

const dateStr = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).messages({
  "string.pattern.base": "{#label} must be a date in YYYY-MM-DD format",
});

module.exports.bookingSchema = Joi.object({
  listingId: Joi.string().hex().length(24).required(),
  checkIn: dateStr.required().label("Check-in"),
  checkOut: dateStr.required().label("Check-out"),
  guests: Joi.number().integer().min(1).max(16).required(),
  idempotencyKey: Joi.string().pattern(/^[A-Za-z0-9_-]{8,64}$/).required(),
  specialRequests: Joi.string().allow("").max(500),
  _csrf: Joi.string().allow(""),
});

const rupees = Joi.string()
  .trim()
  .allow("")
  .pattern(/^\d{1,6}(\.\d{1,2})?$/)
  .messages({ "string.pattern.base": "{#label} must be a rupee amount" });

module.exports.searchQuerySchema = Joi.object({
  country: Joi.string().trim().allow("").max(80),
  category: Joi.string().trim().allow("").max(40),
  minPrice: rupees.label("Min price"),
  maxPrice: rupees.label("Max price"),
  guests: Joi.number().integer().min(1).max(16).allow(""),
  checkIn: dateStr.allow("").label("Check-in"),
  checkOut: dateStr.allow("").label("Check-out"),
  page: Joi.number().integer().min(1).max(1000).allow(""),
});

module.exports.cancelSchema = Joi.object({
  reason: Joi.string().allow("").max(500),
  _csrf: Joi.string().allow(""),
});

module.exports.reviewSchema=Joi.object({
    review:Joi.object({
        rating: Joi.number().required().min(1).max(5),
        comment: Joi.string().required(),
    }).required(),
    _csrf: Joi.string().allow(""),

})
