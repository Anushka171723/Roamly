// Hand-checked map points ([longitude, latitude]) and IANA timezones for the
// sample listings, keyed by "location|country". Seeding never calls Mapbox.
const P = (lng, lat, timezone) => ({ geometry: { type: "Point", coordinates: [lng, lat] }, timezone });

module.exports = {
  "Malibu|United States": P(-118.7798, 34.0259, "America/Los_Angeles"),
  "New York City|United States": P(-74.006, 40.7128, "America/New_York"),
  "Aspen|United States": P(-106.8175, 39.1911, "America/Denver"),
  "Florence|Italy": P(11.2558, 43.7696, "Europe/Rome"),
  "Portland|United States": P(-122.6765, 45.5231, "America/Los_Angeles"),
  "Cancun|Mexico": P(-86.8515, 21.1619, "America/Cancun"),
  "Lake Tahoe|United States": P(-120.0324, 39.0968, "America/Los_Angeles"),
  "Los Angeles|United States": P(-118.2437, 34.0522, "America/Los_Angeles"),
  "Verbier|Switzerland": P(7.2286, 46.0963, "Europe/Zurich"),
  "Serengeti National Park|Tanzania": P(34.8333, -2.3333, "Africa/Nairobi"),
  "Amsterdam|Netherlands": P(4.9041, 52.3676, "Europe/Amsterdam"),
  "Fiji|Fiji": P(178.065, -17.7134, "Pacific/Fiji"),
  "Cotswolds|United Kingdom": P(-1.8433, 51.833, "Europe/London"),
  "Boston|United States": P(-71.0589, 42.3601, "America/New_York"),
  "Bali|Indonesia": P(115.1889, -8.4095, "Asia/Makassar"),
  "Banff|Canada": P(-115.5708, 51.1784, "America/Denver"),
  "Miami|United States": P(-80.1918, 25.7617, "America/New_York"),
  "Phuket|Thailand": P(98.3923, 7.8804, "Asia/Bangkok"),
  "Scottish Highlands|United Kingdom": P(-4.8, 57.1, "Europe/London"),
  "Dubai|United Arab Emirates": P(55.2708, 25.2048, "Asia/Dubai"),
  "Montana|United States": P(-110.3626, 46.8797, "America/Denver"),
  "Mykonos|Greece": P(25.3289, 37.4467, "Europe/Athens"),
  "Costa Rica|Costa Rica": P(-84.0907, 9.9281, "America/Costa_Rica"),
  "Charleston|United States": P(-79.9311, 32.7765, "America/New_York"),
  "Tokyo|Japan": P(139.6917, 35.6895, "Asia/Tokyo"),
  "New Hampshire|United States": P(-71.5724, 43.1939, "America/New_York"),
  "Maldives|Maldives": P(73.5093, 4.1755, "Indian/Maldives"),
};
