/* Cover choices are prepared locally; clients never discover or rank covers. */
(() => {
  window.AEON_ENGLISH_COVERS = {get: id => window.AEON_ENGLISH_COVER_DEFAULTS?.[id] || null};
})();
