// Replace external services before the app is loaded: no Cloudinary upload,
// no Mapbox geocoding, no network.
const path = require("node:path");

// Cloudinary storage -> a multer storage engine that discards the bytes.
const cloudConfigPath = require.resolve(path.join(__dirname, "..", "..", "cloudConfig.js"));
const fakeStorage = {
  _handleFile(req, file, cb) {
    file.stream.on("data", () => {});
    file.stream.on("end", () =>
      cb(null, { path: `https://example.test/upload/${file.originalname}`, filename: `test/${file.originalname}` })
    );
    file.stream.on("error", cb);
  },
  _removeFile(req, file, cb) {
    cb(null);
  },
};
require.cache[cloudConfigPath] = {
  id: cloudConfigPath,
  filename: cloudConfigPath,
  loaded: true,
  exports: { storage: fakeStorage, cloudinary: {} },
};

// Mapbox -> one candidate with a fixed point and no country (so the country
// check is skipped). Tests can count queries via geocodeCalls and script the
// answer with setSearch(fn) / resetSearch().
const geocoder = require("../../utils/geocode");
const geocodeCalls = [];
// Default: the query itself is the place name, relevance 1, country unknown.
const defaultSearch = async (query) => [
  { geometry: { type: "Point", coordinates: [73.8, 15.5] }, countryCode: null, countryName: null, placeName: query, relevance: 1 },
];
let currentSearch = defaultSearch;
// Each call is recorded as the query string; fn receives (query, { countries }).
geocoder.search = async (query, opts = {}) => {
  geocodeCalls.push(query);
  return currentSearch(query, opts);
};

module.exports = {
  geocodeCalls,
  setSearch: (fn) => { currentSearch = fn; },
  resetSearch: () => { currentSearch = defaultSearch; geocodeCalls.length = 0; },
};
