// The only timezones a listing may use (IANA names). The form dropdown and the
// server-side validation both read this list.
const TIMEZONES = [
  "Asia/Kolkata", // default
  "Asia/Colombo", "Asia/Kathmandu", "Asia/Dhaka", "Asia/Karachi", "Indian/Maldives", "Asia/Dubai", "Asia/Riyadh",
  "Asia/Jerusalem", "Asia/Bangkok", "Asia/Jakarta", "Asia/Makassar", "Asia/Singapore", "Asia/Kuala_Lumpur",
  "Asia/Manila", "Asia/Hong_Kong", "Asia/Shanghai", "Asia/Seoul", "Asia/Tokyo",
  "Europe/London", "Europe/Dublin", "Europe/Lisbon", "Europe/Paris", "Europe/Madrid", "Europe/Amsterdam",
  "Europe/Berlin", "Europe/Zurich", "Europe/Rome", "Europe/Athens", "Europe/Istanbul", "Europe/Moscow",
  "Africa/Cairo", "Africa/Casablanca", "Africa/Lagos", "Africa/Nairobi", "Africa/Johannesburg",
  "America/New_York", "America/Toronto", "America/Chicago", "America/Denver", "America/Phoenix",
  "America/Los_Angeles", "America/Vancouver", "America/Anchorage", "Pacific/Honolulu",
  "America/Mexico_City", "America/Cancun", "America/Costa_Rica", "America/Bogota", "America/Lima",
  "America/Sao_Paulo", "America/Argentina/Buenos_Aires", "America/Santiago",
  "Australia/Perth", "Australia/Adelaide", "Australia/Brisbane", "Australia/Sydney",
  "Pacific/Auckland", "Pacific/Fiji",
];

const SET = new Set(TIMEZONES);

module.exports = {
  TIMEZONES,
  isAllowedTimezone: (tz) => typeof tz === "string" && SET.has(tz),
};
