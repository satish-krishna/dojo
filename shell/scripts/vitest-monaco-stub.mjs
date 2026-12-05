export const editor = {
  create: () => ({
    dispose: () => {},
    getValue: () => '',
    setValue: () => {},
    getPosition: () => null,
    setPosition: () => {},
    onDidChangeModelContent: () => ({ dispose: () => {} }),
    onDidChangeCursorPosition: () => ({ dispose: () => {} }),
  }),
  createModel: () => ({
    dispose: () => {},
    getValue: () => '',
    setValue: () => {},
  }),
  setTheme: () => {},
  setModelMarkers: () => {},
};

export const Uri = {
  parse: (value) => ({ toString: () => String(value) }),
};

export const languages = {
  json: {
    jsonDefaults: {
      setDiagnosticsOptions: () => {},
    },
  },
};
