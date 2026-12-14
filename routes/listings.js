const express = require("express");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync.js");
const {isLoggedIn,isOwner,validateListing}=require("../middleware.js");
const listingController=require("../controller/listings.js");
const multer  = require('multer');
const {storage}=require("../cloudConfig.js");
const upload = multer({storage, limits: { fileSize: 5 * 1024 * 1024, files: 1 }});

// Async middleware is always wrapped so errors reach the error handler.
const owner = wrapAsync(isOwner);

router
.route("/")
.get(wrapAsync(listingController.index))
.post(
  isLoggedIn, 
   upload.single('listing[image]'),
     validateListing,
      wrapAsync(listingController.createListings)
    
  );

// New Route
router.get("/new", isLoggedIn,listingController.renderNewForm);

// My Listings Route (must be before /:id)
router.get("/mylistings", isLoggedIn, wrapAsync(listingController.myListings));


router
  .route("/:id")
  .get(wrapAsync(listingController.showListing))
  .put(
    isLoggedIn,
    owner,
    upload.single('listing[image]'),

    validateListing,
    wrapAsync(listingController.updateListing)
  )
  .delete(
    isLoggedIn,
    owner,
    wrapAsync(listingController.destroyListing)
  );

// Advisory availability and price quote (JSON)
router.get("/:id/availability", wrapAsync(listingController.availability));
router.get("/:id/quote", wrapAsync(listingController.quote));

// Edit Route
router.get("/:id/edit", 
  isLoggedIn
  ,owner,
   wrapAsync(listingController.renderEditForm));

module.exports = router;
