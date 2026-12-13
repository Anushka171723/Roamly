const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const passportLocalMongooseModule = require("passport-local-mongoose");
const passportLocalMongoose = passportLocalMongooseModule.default || passportLocalMongooseModule;

const userSchema = new Schema({
  email: {
    type: String,
    required: [true, "Email is required"],
    unique: true,
    lowercase: true,
    trim: true,
    validate: {
      validator: function(v) {
        // Email format validation
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
      },
      message: "Please enter a valid email address"
    }
  },
});

// Configure passport-local-mongoose with custom options
userSchema.plugin(passportLocalMongoose, {
  usernameField: 'username',
  errorMessages: {
    UserExistsError: 'Username already exists',
    MissingUsernameError: 'Username is required',
    MissingPasswordError: 'Password is required',
  },
  usernameValidator: function(username, cb) {
    // Username validation
    if (!username || username.trim().length === 0) {
      return cb(new Error('Username is required'));
    }
    
    if (username.length < 3 || username.length > 20) {
      return cb(new Error('Username must be between 3 and 20 characters'));
    }
    
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
      return cb(new Error('Username can only contain letters, numbers and underscore'));
    }
    
    cb(null);
  }
});

module.exports = mongoose.model("User", userSchema);