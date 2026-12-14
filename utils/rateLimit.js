// Tiny in-memory fixed-window rate limiter (no Redis, per process).
// Good enough to slow down enumeration on a single instance; a multi-instance
// deployment would need a shared store.
function rateLimit({ windowMs, max, message = "Too many requests, please slow down." }) {
  const hits = new Map(); // key -> { count, resetAt }
  const limiter = (req, res, next) => {
    const now = Date.now();
    const key = req.ip || "unknown";
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.set("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ error: message });
    }
    if (hits.size > 10000) {
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }
    next();
  };
  limiter.reset = () => hits.clear();
  return limiter;
}

module.exports = rateLimit;
