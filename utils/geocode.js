// Mapbox forward geocoding behind a small seam so tests can replace it
// (tests assign module.exports.search = async (query) => [candidates]).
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

// The ISO country code and name a Mapbox feature belongs to (null when unknown).
function countryOf(feature) {
  const ctx = (feature.context || []).find((c) => typeof c.id === "string" && c.id.startsWith("country."));
  if (ctx) return { code: ctx.short_code ? String(ctx.short_code).toLowerCase() : null, name: ctx.text || null };
  if (typeof feature.id === "string" && feature.id.startsWith("country.")) {
    const code = feature.properties && feature.properties.short_code;
    return { code: code ? String(code).toLowerCase() : null, name: feature.text || null };
  }
  return { code: null, name: null };
}

// Up to 5 candidates for a free-text query, best first:
// [{ geometry, countryCode, countryName, placeName, relevance }].
// `countries` (ISO codes) limits the search to those countries.
module.exports.search = async function search(query, { countries } = {}) {
  if (!geocodingClient) {
    throw new Error("MAP_TOKEN is missing or invalid in environment variables.");
  }
  const response = await geocodingClient.forwardGeocode({ query, limit: 5, ...(countries && countries.length ? { countries } : {}) }).send();
  return response.body.features.map((feature) => {
    const country = countryOf(feature);
    return {
      geometry: feature.geometry,
      countryCode: country.code,
      countryName: country.name,
      placeName: feature.place_name || feature.text || query,
      relevance: typeof feature.relevance === "number" ? feature.relevance : null,
    };
  });
};
