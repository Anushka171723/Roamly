// Turns a listing's "Location" + "Country" into trusted map coordinates, or a
// 422 with a message the host can act on. Nothing is ever saved as [0, 0].
const geocoder = require("../utils/geocode");
const ExpressError = require("../utils/ExpressError");
const { hasRealLocation } = require("../utils/geo");
const { codeOf } = require("../config/countries");

const NOT_FOUND = "We couldn't find that location — check the city and country.";

async function resolveLocation({ location, country }) {
  const query = `${String(location).trim()}, ${String(country).trim()}`;
  const found = (await geocoder.search(query)).filter((c) => hasRealLocation(c.geometry));
  if (found.length === 0) throw new ExpressError(422, NOT_FOUND);

  const code = codeOf(country);
  const match =
    (code && found.find((c) => c.countryCode === code)) ||
    // Mapbox sometimes omits the country; accept those rather than guess.
    found.find((c) => !c.countryCode);
  if (match) return match.geometry;

  const actual = found[0].countryName || "a different country";
  throw new ExpressError(
    422,
    `"${String(location).trim()}" appears to be in ${actual}, not ${country}. Please fix the location or the country.`
  );
}

module.exports = { resolveLocation, NOT_FOUND };
