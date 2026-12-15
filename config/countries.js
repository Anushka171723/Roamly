// Country names offered in the listing form, with ISO 3166-1 alpha-2 codes.
// The code is used to compare against the country Mapbox reports for a place,
// so spelling differences between sources never cause a false mismatch.
const COUNTRIES = [
  ["Afghanistan", "af"], ["Albania", "al"], ["Algeria", "dz"], ["Andorra", "ad"], ["Angola", "ao"],
  ["Argentina", "ar"], ["Armenia", "am"], ["Australia", "au"], ["Austria", "at"], ["Azerbaijan", "az"],
  ["Bahamas", "bs"], ["Bahrain", "bh"], ["Bangladesh", "bd"], ["Barbados", "bb"], ["Belarus", "by"],
  ["Belgium", "be"], ["Belize", "bz"], ["Benin", "bj"], ["Bhutan", "bt"], ["Bolivia", "bo"],
  ["Bosnia and Herzegovina", "ba"], ["Botswana", "bw"], ["Brazil", "br"], ["Brunei", "bn"], ["Bulgaria", "bg"],
  ["Burkina Faso", "bf"], ["Burundi", "bi"], ["Cambodia", "kh"], ["Cameroon", "cm"], ["Canada", "ca"],
  ["Cape Verde", "cv"], ["Chad", "td"], ["Chile", "cl"], ["China", "cn"], ["Colombia", "co"],
  ["Costa Rica", "cr"], ["Croatia", "hr"], ["Cuba", "cu"], ["Cyprus", "cy"], ["Czech Republic", "cz"],
  ["Denmark", "dk"], ["Dominican Republic", "do"], ["Ecuador", "ec"], ["Egypt", "eg"], ["El Salvador", "sv"],
  ["Estonia", "ee"], ["Ethiopia", "et"], ["Fiji", "fj"], ["Finland", "fi"], ["France", "fr"],
  ["Georgia", "ge"], ["Germany", "de"], ["Ghana", "gh"], ["Greece", "gr"], ["Guatemala", "gt"],
  ["Haiti", "ht"], ["Honduras", "hn"], ["Hungary", "hu"], ["Iceland", "is"], ["India", "in"],
  ["Indonesia", "id"], ["Iran", "ir"], ["Iraq", "iq"], ["Ireland", "ie"], ["Israel", "il"],
  ["Italy", "it"], ["Jamaica", "jm"], ["Japan", "jp"], ["Jordan", "jo"], ["Kazakhstan", "kz"],
  ["Kenya", "ke"], ["Kuwait", "kw"], ["Kyrgyzstan", "kg"], ["Laos", "la"], ["Latvia", "lv"],
  ["Lebanon", "lb"], ["Libya", "ly"], ["Liechtenstein", "li"], ["Lithuania", "lt"], ["Luxembourg", "lu"],
  ["Madagascar", "mg"], ["Malawi", "mw"], ["Malaysia", "my"], ["Maldives", "mv"], ["Mali", "ml"],
  ["Malta", "mt"], ["Mauritius", "mu"], ["Mexico", "mx"], ["Moldova", "md"], ["Monaco", "mc"],
  ["Mongolia", "mn"], ["Montenegro", "me"], ["Morocco", "ma"], ["Mozambique", "mz"], ["Myanmar", "mm"],
  ["Namibia", "na"], ["Nepal", "np"], ["Netherlands", "nl"], ["New Zealand", "nz"], ["Nicaragua", "ni"],
  ["Nigeria", "ng"], ["North Macedonia", "mk"], ["Norway", "no"], ["Oman", "om"], ["Pakistan", "pk"],
  ["Panama", "pa"], ["Papua New Guinea", "pg"], ["Paraguay", "py"], ["Peru", "pe"], ["Philippines", "ph"],
  ["Poland", "pl"], ["Portugal", "pt"], ["Qatar", "qa"], ["Romania", "ro"], ["Russia", "ru"],
  ["Rwanda", "rw"], ["Saudi Arabia", "sa"], ["Senegal", "sn"], ["Serbia", "rs"], ["Seychelles", "sc"],
  ["Singapore", "sg"], ["Slovakia", "sk"], ["Slovenia", "si"], ["South Africa", "za"], ["South Korea", "kr"],
  ["Spain", "es"], ["Sri Lanka", "lk"], ["Sweden", "se"], ["Switzerland", "ch"], ["Taiwan", "tw"],
  ["Tajikistan", "tj"], ["Tanzania", "tz"], ["Thailand", "th"], ["Trinidad and Tobago", "tt"], ["Tunisia", "tn"],
  ["Turkey", "tr"], ["Uganda", "ug"], ["Ukraine", "ua"], ["United Arab Emirates", "ae"], ["United Kingdom", "gb"],
  ["United States", "us"], ["Uruguay", "uy"], ["Uzbekistan", "uz"], ["Venezuela", "ve"], ["Vietnam", "vn"],
  ["Zambia", "zm"], ["Zimbabwe", "zw"],
].map(([name, code]) => Object.freeze({ name, code }));

const NAMES = COUNTRIES.map((c) => c.name);
const byName = new Map(COUNTRIES.map((c) => [c.name, c.code]));

module.exports = { COUNTRIES, NAMES, codeOf: (name) => byName.get(name) || null };
