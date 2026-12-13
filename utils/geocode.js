// Mapbox forward geocoding behind a small seam so tests can replace it
// (tests assign module.exports.geocode = async () => geometry).
const mbxGeocoding = require("@mapbox/mapbox-sdk/services/geocoding");
const ExpressError = require("./ExpressError");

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

module.exports.geocode = async function geocode(location) {
  if (!geocodingClient) {
    throw new Error("MAP_TOKEN is missing or invalid in environment variables.");
  }
  const response = await geocodingClient.forwardGeocode({ query: location, limit: 1 }).send();
  const feature = response.body.features[0];
  if (!feature) throw new ExpressError(400, "Could not find that location on the map.");
  return feature.geometry;
};
