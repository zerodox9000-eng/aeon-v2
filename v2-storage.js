(() => {
  const prefix = 'aeon-v2:';
  for (const name of ['localStorage', 'sessionStorage']) {
    const storage = window[name];
    const keys = () => Array.from({ length: storage.length }, (_, index) => storage.key(index))
      .filter(key => key?.startsWith(prefix));
    Object.defineProperty(window, name, { value: {
      get length() { return keys().length; },
      key: index => keys()[index]?.slice(prefix.length) ?? null,
      getItem: key => storage.getItem(prefix + key),
      setItem: (key, value) => storage.setItem(prefix + key, value),
      removeItem: key => storage.removeItem(prefix + key),
      clear: () => keys().forEach(key => storage.removeItem(key)),
    } });
  }
})();