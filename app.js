if (process.env.NODE_ENV != "production" && process.env.NODE_ENV != "test") {
  require('dotenv').config();
}
const express = require("express");
const app = express();
const mongoose = require("mongoose");
const path = require("path");
const methodOverride = require("method-override");
const ejsMate = require("ejs-mate");
const ExpressError = require("./utils/ExpressError.js");
const listingRouter= require("./routes/listings.js");
const reviewsRouter = require("./routes/review.js");
const bookingRouter = require("./routes/bookings.js");
const session = require("express-session");
const MongoStore = require("connect-mongo").default;
const flash = require("connect-flash");
const passport=require("passport");
const LocalStrategy=require("passport-local");
const User = require("./models/user"); 
const userRouter=require("./routes/user.js");

// Importing this file must not connect to MongoDB or listen on a port.
// server.js owns the connection and app.listen(); see start() there.

// Razorpay webhook: needs the RAW body for HMAC verification, so it is mounted
// before the JSON/urlencoded parsers, sessions and CSRF (signature-authenticated).
app.post(
  "/webhooks/razorpay",
  express.raw({ type: "application/json", limit: "1mb" }),
  require("./utils/wrapAsync")(require("./controller/payments").webhook)
);

// Middleware
app.use(methodOverride("_method"));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "/public")));

// View Engine
app.engine("ejs", ejsMate);
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// View helpers
app.locals.formatPaise = require("./utils/money").formatPaise;
app.locals.safeJson = require("./utils/safeJson");
app.locals.COUNTRY_NAMES = require("./config/countries").NAMES;
app.locals.TIMEZONES = require("./config/timezones").TIMEZONES;
app.locals.hasRealLocation = require("./utils/geo").hasRealLocation;
app.locals.timezoneOf = require("./utils/listingPricing").timezoneOf;
app.locals.paiseToRupeesString = require("./utils/money").paiseToRupeesString;
app.locals.nightlyPaiseOf = require("./utils/listingPricing").nightlyPaiseOf;
Object.assign(app.locals, require("./utils/bookingView"));

// Session store reuses the mongoose client once server.js (or a test) connects.
const clientPromise = new Promise((resolve) => {
  mongoose.connection.once("connected", () => resolve(mongoose.connection.getClient()));
});
const store=MongoStore.create({
  clientPromise,
  crypto:{
    secret:process.env.SECRET,
  },
  touchAfter:24*60*60,
});
store.on("error",(err)=>{
  console.log("ERROR in MONGO SESSION STORE",err);
});
// Session Config
const sessionOptions = {
  store,
  secret: process.env.SECRET,
  resave: false,
  saveUninitialized: true,
  cookie: {
    maxAge: 7 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: "lax", // not sent on cross-site POSTs (defence in depth with CSRF tokens)
    secure: process.env.NODE_ENV === "production", // HTTPS only in production
  },
};

// Behind a TLS-terminating proxy in production, so secure cookies work.
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);

app.use(session(sessionOptions));
app.use(flash());

app.use(passport.initialize());
app.use(passport.session());

passport.use(new LocalStrategy(User.authenticate()));
passport.serializeUser(User.serializeUser());
passport.deserializeUser(User.deserializeUser());

// Flash middleware
app.use((req, res, next) => {
  res.locals.success = req.flash("success");
  res.locals.error=req.flash("error");
  // Per-request: app.locals is shared by every request and leaked users across sessions.
  res.locals.currUser = req.user;
  next();
});

// CSRF: every unsafe request needs the per-session token (see utils/csrf.js).
app.use(require("./utils/csrf").csrfProtection);

// Host detection middleware
app.use(async (req, res, next) => {
  try {
    if (req.user) {
      const Listing = require("./models/listing");
      res.locals.isHost = Boolean(await Listing.exists({ owner: req.user._id }));
    } else {
      res.locals.isHost = false;
    }
    next();
  } catch (err) {
    next(err); // never leave the request hanging
  }
});

// Routes

// Root route (HOME)
app.get("/", (req, res) => {
  res.redirect("/listings");
});
app.use("/users", userRouter);

// Add these redirects here
app.get("/login", (req, res) => res.redirect("/users/login"));
app.get("/signup", (req, res) => res.redirect("/users/signup"));

app.use("/listings", listingRouter);
app.use("/listings/:id/reviews", reviewsRouter);
app.use("/bookings", bookingRouter);
app.use("/wishlist", require("./routes/wishlist.js"));

// 404 handler below
app.all("*", (req, res, next) => {
  next(new ExpressError(404, "Page Not Found!"));
});


// Error Handler: correct status, error page (or JSON), no internals leaked on 5xx.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const statusCode = Number.isInteger(err.statusCode) ? err.statusCode : 500;
  const message = statusCode < 500 ? err.message || "Request failed" : "Something went wrong";
  if (statusCode >= 500 && process.env.NODE_ENV !== "test") console.error(err);
  if (res.locals.currUser === undefined) res.locals.currUser = req.user;
  if (res.locals.isHost === undefined) res.locals.isHost = false;
  if (!res.locals.success) res.locals.success = [];
  if (!res.locals.error) res.locals.error = [];
  if (res.locals.csrfToken === undefined) {
    res.locals.csrfToken = req.session ? require("./utils/csrf").tokenFor(req) : "";
  }
  res.status(statusCode);
  if (req.accepts(["html", "json"]) === "json") {
    return res.json({ error: message, code: err.code });
  }
  res.render("error", { statusCode, message });
});

module.exports = app;

// Backward compatibility: `node app.js` still starts the server.
if (require.main === module) {
  require("./server.js").start();
}
