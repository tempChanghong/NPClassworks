import {joinWorkspaces, on} from "@/utils/socketClient";

// Keep promises out of Pinia state. A confirmed mutation can supersede a
// pre-write read immediately, while ordinary callers share the entire scan.
const reads = new WeakMap();

export function sharedRead(store, name, scope, force, read) {
  let tasks = reads.get(store);
  if (!tasks) {
    tasks = new Map();
    reads.set(store, tasks);
  }
  const previous = tasks.get(name);
  if (!force && previous?.scope === scope && previous.current()) return previous.promise;
  const task = {scope, current: () => true};
  task.promise = read(current => { task.current = current; }).finally(() => {
    if (tasks.get(name) === task) tasks.delete(name);
  });
  tasks.set(name, task);
  return task.promise;
}

export function activeReads(store, role) {
  const tasks = reads.get(store);
  const names = role === "teacher" ? ["history", "actions"] : ["student"];
  return names.map(name => tasks?.get(name)).filter(task => task?.current()).map(task => task.promise);
}

// Wait briefly for all batches to enter their rooms before the first read.
// A disconnected socket is handled by onConnect. A slow acknowledgement
// must not block HTTP, but its eventual arrival requires reconciliation.
const lateRooms = new WeakMap();
const awaitingConnection = new WeakMap();

// If discovery finished just before connect, the first HTTP request is
// still gated. Joining now covers it without scheduling a second scan.
export function connectBeforeRead(store) {
  const waiting = awaitingConnection.get(store);
  if (!waiting || store.realtimeWorkspaceIds.length !== waiting.size ||
      !store.realtimeWorkspaceIds.every(id => waiting.has(id))) return false;
  return joinWorkspaces([...waiting], {connectedOnly: true});
}

export function joinBeforeRead(store) {
  const ids = store.realtimeWorkspaceIds;
  if (!ids.length) return;
  const missing = new Set(ids);
  awaitingConnection.delete(store);
  if (!joinWorkspaces(ids, {connectedOnly: true})) awaitingConnection.set(store, missing);
  const late = lateRooms.get(store) || new Set();
  lateRooms.set(store, late);
  for (const id of late) if (!missing.has(id)) late.delete(id);
  return new Promise(resolve => {
    const finish = () => {
      if (awaitingConnection.get(store) === missing) awaitingConnection.delete(store);
      clearTimeout(timer);
      off();
      resolve();
    };
    const off = on("workspaces-joined", result => {
      for (const id of result?.workspaceIds || []) missing.delete(id);
      if (!missing.size) finish();
    });
    const timer = setTimeout(() => {
      const active = new Set(store.realtimeWorkspaceIds);
      for (const id of missing) if (active.has(id)) late.add(id);
      finish();
    }, 150);
  });
}

export function joinedAfterRead(store, result) {
  const missing = lateRooms.get(store);
  if (!missing?.size) return false;
  let changed = false;
  for (const id of result?.workspaceIds || []) {
    if (missing.delete(id) && store.realtimeWorkspaceIds.includes(id)) changed = true;
  }
  return changed;
}
