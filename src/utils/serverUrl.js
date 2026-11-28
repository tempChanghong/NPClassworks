// The deployment declaration and both browser clients must choose the same API.
export function configuredServerUrl(developmentOverride, productionUrl) {
  return developmentOverride || productionUrl || null;
}

export function getServerUrl() {
  return configuredServerUrl(import.meta.env.DEV && import.meta.env.VITE_SERVER_URL, import.meta.env.VITE_DEFAULT_KV_SERVER) || window.location.origin;
}
