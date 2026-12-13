// Single source of "now" so tests can freeze and advance time without waiting.
let frozen = null;

module.exports.now = () => (frozen ? new Date(frozen.getTime()) : new Date());

module.exports.setNow = (date) => {
  frozen = new Date(date);
};

module.exports.advance = (ms) => {
  frozen = new Date((frozen ? frozen.getTime() : Date.now()) + ms);
};

module.exports.reset = () => {
  frozen = null;
};
