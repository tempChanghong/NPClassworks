export const SETUP_STATUS_TIMEOUT_MS = 3000;

const completionKey = api => "npclassworks:setup-completed:" + api.replace(/\/$/, "");

export function hasCompletedSetup(api, storage = sessionStorage) {
  try {
    return storage.getItem(completionKey(api)) === "true";
  } catch {
    return false;
  }
}

export function rememberCompletedSetup(status, api, storage = sessionStorage) {
  if (status?.state !== "COMPLETED") return false;
  try {
    storage.setItem(completionKey(api), "true");
  } catch {
    // A blocked sessionStorage must not prevent the application from opening.
  }
  return true;
}

export function clearCompletedSetup(api, storage = sessionStorage) {
  try {
    storage.removeItem(completionKey(api));
  } catch {
    // Ignore unavailable browser storage.
  }
}
