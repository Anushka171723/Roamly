const User = require("../../models/user");
const Listing = require("../../models/listing");

let seq = 0;
const PASSWORD = "Test@1234";

async function createUser(name) {
  seq += 1;
  const username = name || `user_${Date.now() % 100000}_${seq}`;
  const user = new User({ username, email: `${username}@example.test` });
  await User.register(user, PASSWORD);
  user.plainPassword = PASSWORD;
  return user;
}

// Inserts a listing directly: no Cloudinary upload, no Mapbox geocoding.
async function createListing(owner, overrides = {}) {
  seq += 1;
  const listing = new Listing({
    title: `Test listing ${seq}`,
    description: "A test listing",
    image: { url: "https://example.test/img.jpg", filename: "test" },
    pricing: { nightlyPaise: 100000, cleaningFeePaise: 10000 },
    location: "Goa",
    country: "India",
    category: "Rooms",
    owner: owner._id,
    geometry: { type: "Point", coordinates: [73.8, 15.5] },
    ...overrides,
  });
  await listing.save();
  return listing;
}

module.exports = { createUser, createListing, PASSWORD };
