const User=require("../models/user.js");

// Password validation function
function validatePassword(password) {
    const errors = [];
    
    if (!password || password.trim().length === 0) {
        errors.push("Password is required");
        return errors;
    }
    
    if (password.length < 8) {
        errors.push("Password must be at least 8 characters long");
    }
    
    // Check for: 1 uppercase, 1 lowercase, 1 number, 1 special character
    const hasUpperCase = /[A-Z]/.test(password);
    const hasLowerCase = /[a-z]/.test(password);
    const hasNumber = /\d/.test(password);
    const hasSpecialChar = /[@$!%*?&]/.test(password);
    
    if (!hasUpperCase || !hasLowerCase || !hasNumber || !hasSpecialChar) {
        errors.push("Password must contain at least 1 uppercase letter, 1 lowercase letter, 1 number, and 1 special character (@$!%*?&)");
    }
    
    return errors;
}

// Check if email exists (for real-time validation)
// Decision (task S.6): these live checks are kept for signup UX. They reveal
// whether an email/username exists, but so does the signup form itself, so the
// residual risk is accepted. Mitigations: strings only (no query operators),
// per-IP rate limit (routes/user.js), and CSRF token required.
module.exports.checkEmail = async (req, res) => {
    const { email } = req.body || {};
    if (typeof email !== "string" || email.length > 254) return res.status(400).json({ error: "email must be a string" });
    const existingUser = await User.exists({ email: email.toLowerCase() });
    res.json({ exists: !!existingUser });
};

// Check if username exists (for real-time validation)
module.exports.checkUsername = async (req, res) => {
    const { username } = req.body || {};
    if (typeof username !== "string" || username.length > 20) return res.status(400).json({ error: "username must be a string" });
    const existingUser = await User.exists({ username });
    res.json({ exists: !!existingUser });
};

module.exports.renderSignupForm=(req,res)=>{
    res.render("users/signup.ejs");
};

module.exports.signup=async (req, res, next) => {
    try {
        let { username, email, password, confirmPassword } = req.body;
        
        if (typeof username !== "string" || typeof email !== "string" || typeof password !== "string") {
            req.flash("error", "Please fill in all fields.");
            return res.redirect("/signup");
        }
        
        // Check if passwords match
        if (password !== confirmPassword) {
            console.log("Error: Passwords do not match");
            req.flash("error", "Passwords do not match. Please try again.");
            return res.redirect("/signup");
        }
        
        // Validate password
        const passwordErrors = validatePassword(password);
        if (passwordErrors.length > 0) {
            console.log("Error: Password validation failed:", passwordErrors);
            req.flash("error", passwordErrors.join(". "));
            return res.redirect("/signup");
        }
        
        // Check if email already exists
        const existingEmail = await User.findOne({ email: email.toLowerCase() });
        if (existingEmail) {
            req.flash("error", "An account with this email already exists. Please use a different email or log in.");
            return res.redirect("/signup");
        }
        
        // Create new user
        const newUser = new User({ email: email.toLowerCase(), username: username });
        const registeredUser = await User.register(newUser, password);
        console.log("User registered successfully:", registeredUser.username);
        
        // Auto-login after signup
        req.login(registeredUser,(err)=>{
            if(err){
                console.log("Error during auto-login:", err);
                return next(err);
            }
            console.log("User logged in successfully");
            req.flash("success","🎉 Account created successfully! Welcome to Roamly.");
            res.redirect("/listings");
        });
    } catch (e) {
        console.log("Signup error caught:", e.name, e.message);
        // Handle username already exists error
        if (e.name === 'UserExistsError') {
            req.flash("error", "Username already taken. Please choose a different username.");
        } else if (e.message) {
            req.flash("error", `Signup failed: ${e.message}`);
        } else {
            req.flash("error", "Something went wrong. Please try again.");
        }
        res.redirect("/signup");
    }
};
module.exports.renderLoginForm=(req, res) => {
    const { redirectUrl } = req.query;

    if (redirectUrl && redirectUrl.startsWith("/") && !redirectUrl.startsWith("//")) {
        req.session.redirectUrl = redirectUrl;
    }

    res.render("users/login.ejs");
};
module.exports.login=async (req, res) => {
        req.flash("success", "Welcome back to Wanderlust!");
        const redirectUrl = res.locals.redirectUrl || "/listings";
        res.redirect(redirectUrl);
    };
module.exports.logout=(req,res,next)=>{
    req.logout((err)=>{
        if(err){
            return next(err);
        }
        req.flash("success","You have been logged out!");
        res.redirect("/listings");
    });
};
