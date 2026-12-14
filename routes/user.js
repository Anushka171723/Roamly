const express = require("express");
const router = express.Router();
const User = require("../models/user.js");
const wrapAsync = require("../utils/wrapAsync");
const passport=require("passport");
const {saveRedirectUrl}=require("../middleware.js");
const userController=require("../controller/users.js");

// Real-time validation endpoints (rate-limited; see the decision in controller/users.js)
const rateLimit = require("../utils/rateLimit");
const checkLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 30 });
router.checkLimiter = checkLimiter;
router.post("/check-email", checkLimiter, wrapAsync(userController.checkEmail));
router.post("/check-username", checkLimiter, wrapAsync(userController.checkUsername));

router
.route("/signup")
.get(userController.renderSignupForm)
.post(wrapAsync(userController.signup));

router
.route("/login")
.get(userController.renderLoginForm)
.post(saveRedirectUrl, 
      passport.authenticate("local", {
        failureRedirect: "/login",
                failureFlash: true
    }), 
    userController.login
);


// POST only (CSRF-protected): a link or image can no longer log users out.
router.post("/logout",userController.logout);

module.exports = router;
