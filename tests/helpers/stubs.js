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

// Mapbox -> fixed point. Tests can count calls via geocodeCalls.
const geocoder = require("../../utils/geocode");
const geocodeCalls = [];
geocoder.geocode = async (location) => {
  geocodeCalls.push(location);
  return { type: "Point", coordinates: [73.8, 15.5] };
};

module.exports = { geocodeCalls };
