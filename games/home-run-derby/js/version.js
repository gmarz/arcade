// The arcade's version, YYYY.MM.DD.N: the date of the commit and its number
// that day. Set automatically on every commit by .githooks/pre-commit; don't
// edit it by hand.
(function (root) {
  const VERSION = '2026.12.19.20';
  if (typeof module !== 'undefined' && module.exports) module.exports = VERSION;
  else root.HRD_VERSION = VERSION;
})(typeof window !== 'undefined' ? window : globalThis);
