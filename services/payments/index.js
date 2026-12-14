// Payment provider selection. Razorpay is used only when PAYMENTS_PROVIDER=razorpay
// AND its keys are present; otherwise the simulated provider is active.
const simulated = require("./simulated");

function razorpayConfigured() {
  return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}

function activeProviderName() {
  return process.env.PAYMENTS_PROVIDER === "razorpay" && razorpayConfigured() ? "razorpay" : "simulated";
}

function providerFor(name) {
  if (name === "razorpay") return require("./razorpay");
  return simulated;
}

function activeProvider() {
  return providerFor(activeProviderName());
}

module.exports = { activeProvider, activeProviderName, providerFor, razorpayConfigured };
