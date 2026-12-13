const express = require("express");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync");
const { isLoggedIn } = require("../middleware");
const wishlistController = require("../controller/wishlist");

router.get("/", isLoggedIn, wrapAsync(wishlistController.index));
router.post("/:listingId", isLoggedIn, wrapAsync(wishlistController.add));
router.delete("/:listingId", isLoggedIn, wrapAsync(wishlistController.remove));

module.exports = router;
