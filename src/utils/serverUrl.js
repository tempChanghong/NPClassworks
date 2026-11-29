// The deployment declaration and both browser clients must choose the same API.
export function configuredServerUrl(developmentOverride, productionUrl) {
  return developmentOverride || productionUrl || null;
}

export function resolveServerUrl(websiteOrigin, configuredUrl) {
  // The public website and its KV are separately hosted. Self-hosted sites
  // still use their own origin unless the operator supplies an API address.
  return configuredUrl || (websiteOrigin === 'https://newfires.top' ? 'https://api.newfires.top' : websiteOrigin);
}

export function getServerUrl() {
  return resolveServerUrl(window.location.origin,
    configuredServerUrl(import.meta.env.DEV && import.meta.env.VITE_SERVER_URL, import.meta.env.VITE_DEFAULT_KV_SERVER));
}
