const DEFAULT_MAX_OFFLINE_OFFSET_AGE_MS = 6 * 60 * 60 * 1000;

export function createServerClock({
  monotonicNow,
  wallNow = () => Date.now(),
  maxOfflineOffsetAgeMs = DEFAULT_MAX_OFFLINE_OFFSET_AGE_MS,
} = {}) {
  const mono = typeof monotonicNow === "function"
    ? monotonicNow
    : () => (typeof globalThis.performance !== "undefined" && typeof globalThis.performance.now === "function"
      ? globalThis.performance.now()
      : wallNow());

  let anchor = null;
  let offlineOffset = null;

  return {
    record(serverTimestamp) {
      const serverMs = typeof serverTimestamp === "number"
        ? serverTimestamp
        : serverTimestamp
          ? Date.parse(serverTimestamp)
          : NaN;
      if (!Number.isFinite(serverMs)) return null;
      const monotonicMs = mono();
      const wallMs = wallNow();
      anchor = {serverMs, monotonicMs};
      offlineOffset = {offsetMs: serverMs - wallMs, recordedAtWallMs: wallMs};
      return serverMs;
    },

    restoreOfflineOffset(offsetMs, recordedAtWallMs) {
      if (!Number.isFinite(offsetMs) || !Number.isFinite(recordedAtWallMs)) return false;
      if (!offlineOffset || recordedAtWallMs > offlineOffset.recordedAtWallMs) {
        offlineOffset = {offsetMs, recordedAtWallMs};
      }
      return true;
    },

    nowMs({online = true, allowOfflineOffset = true} = {}) {
      if (online && anchor) {
        return anchor.serverMs + Math.max(0, mono() - anchor.monotonicMs);
      }
      if (allowOfflineOffset && anchor) {
        const elapsed = mono() - anchor.monotonicMs;
        if (elapsed >= 0 && elapsed <= maxOfflineOffsetAgeMs) {
          return anchor.serverMs + elapsed;
        }
        return null;
      }
      if (allowOfflineOffset && offlineOffset) {
        const elapsedWall = wallNow() - offlineOffset.recordedAtWallMs;
        if (elapsedWall >= -60_000 && elapsedWall <= maxOfflineOffsetAgeMs) {
          return wallNow() + offlineOffset.offsetMs;
        }
      }
      return null;
    },

    clearOnlineAnchor() {
      anchor = null;
    },

    reset() {
      anchor = null;
      offlineOffset = null;
    },
  };
}
