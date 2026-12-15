// Turns a listing's "Location" + "Country" into trusted map coordinates, or a
// 422 with a message the host can act on. Nothing is ever saved as [0, 0].
//
// Mapbox is forgiving to a fault: "mumbai, Switzerland" fuzzily matches streets
// called "Switzerland Road", and "Paris" inside India matches a village called
// "Parisutham Nagar". So a candidate is accepted only if
//   1. it is inside the chosen country (the search is limited to it),
//   2. Mapbox is confident (relevance >= MIN_RELEVANCE), and
//   3. the first word of the typed location is a whole word of the result's name.
// Only Mapbox's top-ranked candidate is considered: lower-ranked ones are where
// accidents live (the 5th hit for "Paris" in India is a neighbourhood named
// "Paris Nagar"). When nothing qualifies, an unfiltered search tells "that
// place is in another country" apart from "can't find it".
const geocoder = require("../utils/geocode");
const ExpressError = require("../utils/ExpressError");
const { hasRealLocation } = require("../utils/geo");
const { codeOf } = require("../config/countries");

const MIN_RELEVANCE = 0.9;
const NOT_FOUND = "We couldn't find that location — check the city and country.";

const words = (text) =>
  String(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

function nameMatches(location, placeName) {
  const first = words(location)[0];
  return Boolean(first) && words(placeName).includes(first);
}

function confident(candidate, location) {
  return (
    hasRealLocation(candidate.geometry) &&
    (candidate.relevance === null || candidate.relevance === undefined || candidate.relevance >= MIN_RELEVANCE) &&
    nameMatches(location, candidate.placeName || "")
  );
}

async function resolveLocation({ location, country }) {
  const place = String(location).trim();
  const countryName = String(country).trim();
  const code = codeOf(countryName);
  const inCountry = code ? { countries: [code] } : undefined;

  // 1. Inside the chosen country: the place alone, then "place, country".
  for (const query of [place, `${place}, ${countryName}`]) {
    const [top] = await geocoder.search(query, inCountry);
    if (top && confident(top, place) && (!code || !top.countryCode || top.countryCode === code)) return top.geometry;
  }

  // 2. Not there. Is it a well-known place in some other country?
  const [other] = await geocoder.search(place);
  const elsewhere = other && confident(other, place) && other.countryCode && other.countryCode !== code ? other : null;
  if (elsewhere) {
    throw new ExpressError(
      422,
      `"${place}" appears to be in ${elsewhere.countryName || "a different country"}, not ${countryName}. Please fix the location or the country.`
    );
  }
  throw new ExpressError(422, NOT_FOUND);
}

module.exports = { resolveLocation, NOT_FOUND, nameMatches };
