import {computed, onBeforeUnmount, ref, shallowRef} from "vue";

export function useTimedUndo(durationMs = 10000) {
  const undoOffer = shallowRef(null);
  const undoBusy = ref(false);
  const remainingMs = ref(0);
  let expiresAt = 0;
  let timer = null;

  const remainingSeconds = computed(() => Math.max(0, Math.ceil(remainingMs.value / 1000)));

  function clearUndo() {
    window.clearInterval(timer);
    timer = null;
    undoOffer.value = null;
    remainingMs.value = 0;
    expiresAt = 0;
  }

  function updateRemaining() {
    remainingMs.value = Math.max(0, expiresAt - Date.now());
    if (remainingMs.value === 0 && !undoBusy.value) clearUndo();
  }

  function offerUndo({message, undo}) {
    clearUndo();
    undoOffer.value = {message, undo};
    expiresAt = Date.now() + durationMs;
    updateRemaining();
    timer = window.setInterval(updateRemaining, 250);
  }

  async function executeUndo() {
    if (undoBusy.value) return false;
    updateRemaining();
    const offer = undoOffer.value;
    if (!offer) return false;
    undoBusy.value = true;
    try {
      await offer.undo();
      return true;
    } finally {
      // Completion (including failure) only withdraws the offer that was executed.
      if (undoOffer.value === offer) clearUndo();
      undoBusy.value = false;
      updateRemaining();
    }
  }

  onBeforeUnmount(clearUndo);

  return {undoOffer, undoBusy, remainingSeconds, offerUndo, executeUndo, clearUndo};
}
