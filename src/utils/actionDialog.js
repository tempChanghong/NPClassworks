import {reactive} from "vue";

const defaultState = () => ({
  open: false,
  mode: "confirm",
  title: "请确认",
  message: "",
  details: [],
  confirmText: "确认",
  cancelText: "取消",
  alternativeText: "",
  color: "primary",
  label: "",
  value: "",
  secret: false,
  rules: [],
});

export const actionDialogState = reactive(defaultState());

let resolver = null;

function openDialog(options) {
  if (resolver) resolver(null);
  Object.assign(actionDialogState, defaultState(), options, {open: true});
  return new Promise((resolve) => {
    resolver = resolve;
  });
}

export async function confirmAction(options = {}) {
  return (await openDialog({...options, mode: "confirm"})) === true;
}

export function chooseAction(options) {
  return openDialog({...options, mode: "choice"});
}

export async function promptAction(options = {}) {
  return await openDialog({...options, mode: "prompt"});
}

export function settleActionDialog(confirmed, alternative = false) {
  if (!resolver) return;
  const resolve = resolver;
  resolver = null;
  let result = null;
  if (actionDialogState.mode === "choice") {
    if (alternative) result = "alternative";
    else if (confirmed) result = "confirm";
  } else if (confirmed) {
    result = actionDialogState.mode === "prompt" ? actionDialogState.value : true;
  }
  if (actionDialogState.secret) actionDialogState.value = "";
  actionDialogState.open = false;
  resolve(result);
}
