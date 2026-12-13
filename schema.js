const Joi = require("joi");
const { isValidTimezone } = require("./utils/dates");

module.exports.listingSchema = Joi.object({
  listing: Joi.object({
    title: Joi.string().required(),
    description: Joi.string().required(),
    location: Joi.string().required(),
    country: Joi.string().required(),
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
    timezone: Joi.string()
      .trim()
      .custom((value, helpers) => (isValidTimezone(value) ? value : helpers.error("any.invalid")))
      .messages({ "any.invalid": "Timezone must be a valid IANA name, e.g. Asia/Kolkata" }),
    image: Joi.string().allow("", null),
  }).required(),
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

module.exports.cancelSchema = Joi.object({
  reason: Joi.string().allow("").max(500),
  _csrf: Joi.string().allow(""),
});

module.exports.reviewSchema=Joi.object({
    review:Joi.object({
        rating: Joi.number().required().min(1).max(5),
        comment: Joi.string().required(),
    }).required(),

})
