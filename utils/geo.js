// True when a stored GeoJSON point is a usable map location: two finite numbers
// in range and not the [0, 0] placeholder (a spot in the ocean off Africa).
function hasRealLocation(geometry) {
  const c = geometry && Array.isArray(geometry.coordinates) ? geometry.coordinates : null;
  if (!c || c.length < 2) return false;
  const [lng, lat] = c;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (Math.abs(lng) > 180 || Math.abs(lat) > 90) return false;
  return !(lng === 0 && lat === 0);
}

module.exports = { hasRealLocation };
