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
    expires: Date.now() + 7 * 24 * 60 * 60 * 1000,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    httpOnly: true,
  },
};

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

// Host detection middleware
app.use(async (req, res, next) => {
  if (req.user) {
    const Listing = require("./models/listing");
    const userListings = await Listing.countDocuments({ owner: req.user._id });
    res.locals.isHost = userListings > 0;
  } else {
    res.locals.isHost = false;
  }
  next();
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
app.get("/logout", (req, res) => res.redirect("/users/logout"));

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
