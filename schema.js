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

module.exports.reviewSchema=Joi.object({
    review:Joi.object({
        rating: Joi.number().required().min(1).max(5),
        comment: Joi.string().required(),
    }).required(),

})
