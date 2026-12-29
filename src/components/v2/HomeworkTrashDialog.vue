<template>
  <v-dialog
    :model-value="visible"
    :persistent="busy"
    max-width="760"
    scrollable
    @update:model-value="close"
  >
    <v-card class="trash rounded-xl">
      <v-card-title class="d-flex align-center ga-2 px-5 pt-5">
        <v-icon :icon="deleting ? 'mdi-trash-can-outline' : 'mdi-delete-restore'" />
        {{ title }}
        <v-spacer />
        <v-btn
          v-if="stage === 'list'"
          :disabled="busy"
          icon="mdi-refresh"
          aria-label="刷新回收站"
          variant="text"
          @click="load()"
        />
      </v-card-title>
      <v-progress-linear
        v-if="busy"
        indeterminate
      />
      <v-card-text aria-live="polite">
        <v-alert
          v-if="error"
          type="warning"
          variant="tonal"
          class="mb-4"
        >
          {{ error }}
        </v-alert>
        <template v-if="stage === 'list'">
          <p>按删除时间排列，北京时间次日零点清除。{{ screen ? '仅显示这台大屏删除的作业。' : '' }}</p>
          <p
            v-if="!busy && !entries.length && !error"
            class="py-8 text-center"
          >
            暂无可恢复的作业
          </p>
          <article
            v-for="row in entries"
            :key="row.trashId"
            class="py-4 border-b"
          >
            <strong>{{ label(row) }}</strong>
            <p class="text-medium-emphasis">
              {{ beijingTime(row.deletedAt) }} 删除 · {{ row.deletedByType === 'ACCOUNT' ? '教师' : '大屏' }}
              · {{ expiry(row.expiresAt) }} 清除
            </p>
            <p class="copy">
              {{ row.title }} {{ row.content }}
            </p>
            <v-btn
              :disabled="busy"
              variant="tonal"
              color="primary"
              @click="select(row)"
            >
              恢复作业
            </v-btn>
          </article>
        </template>
        <template v-else-if="stage === 'damaged'">
          上次操作的本机记录已损坏，无法查询回执。请先核对作业板和回收站，清除本机记录不会发送任何请求。
        </template>
        <template v-else-if="stage === 'pending'">
          <p>上次操作的结果还未确认。只查询回执，不会自动重发。</p>
          <p>{{ pending.action === 'TRASH' ? '删除' : '恢复' }} · {{ label(pending) }}</p>
          <p>原作业编号 {{ pending.publicationId }} · 版本 {{ pending.revision }}</p>
          <template v-if="snapshot">
            <p class="mt-4">
              未找到回执。请核对该班组的同日同科作业，网络延迟时结果仍可能变化。
            </p>
            <p
              v-for="peer in snapshot"
              :key="peer.id"
              class="copy"
            >
              {{ peer.id === pending.publicationId ? '【原作业】' : '' }}{{ peer.title }} {{ peer.content }}
            </p>
            <p v-if="!snapshot.length">
              当前作业板没有匹配的作业。
            </p>
          </template>
        </template>
        <template v-else-if="stage === 'done'">
          <p>{{ label(receipt) }}</p>
          <p>{{ receipt.action === 'TRASH' ? '已移入回收站，' + expiry(receipt.expiresAt) + ' 清除。' : '已恢复至原日期，其他作业不变。' }}</p>
        </template>
        <template v-else-if="selected">
          <v-radio-group
            v-if="deleting && choices.length > 1"
            v-model="target"
            :disabled="busy"
            label="只删除一个班组，请选择"
          >
            <v-radio
              v-for="space in choices"
              :key="space.id"
              :label="space.name"
              :value="space.id"
            />
          </v-radio-group>
          <strong>{{ label(selected, target) }}</strong>
          <p v-if="deleting">
            仅移除所选班组已发布的作业，其他班组不变。北京时间次日 00:00 清除。
            <span v-if="screen">本机草稿单独保留，不会提交。</span>
          </p>
          <p v-else-if="review">
            作业已变化。单独恢复会保留现有作业，请核对两边的内容。
          </p>
          <p v-else>
            恢复至原日期，不覆盖现有作业。
          </p>
          <div :class="{'comparison': review}">
            <div>
              <h4 v-if="review">
                待恢复
              </h4>
              <p class="copy">
                {{ selected.title }} {{ selected.content }}
              </p>
            </div>
            <div v-if="review">
              <h4>当前同日同科</h4>
              <p v-if="!review.items.length">
                原发布已变化，当前班组没有其他同科作业。
              </p>
              <p
                v-for="peer in review.items"
                :key="peer.id"
                class="copy"
              >
                {{ peer.title }} {{ peer.content }}
              </p>
            </div>
          </div>
          <p
            v-if="remaining < 60"
            class="text-error"
          >
            {{ remaining > 0 ? '距清除不足 ' + (remaining + 1) + ' 分钟' : '已到清除时间或不足一分钟' }}
          </p>
        </template>
      </v-card-text>
      <v-card-actions class="pa-4 flex-wrap">
        <v-btn
          :disabled="busy"
          size="large"
          autofocus
          @click="close"
        >
          {{ deleting || stage === 'restore' ? '取消' : '关闭' }}
        </v-btn>
        <v-spacer />
        <v-btn
          v-if="stage === 'damaged'"
          @click="forgetDamaged"
        >
          清除损坏记录
        </v-btn>
        <v-btn
          v-if="snapshot"
          :disabled="busy"
          @click="lookup(true)"
        >
          已核对，结束查询
        </v-btn>
        <v-btn
          v-if="stage === 'pending'"
          :disabled="busy"
          @click="lookup()"
        >
          查询回执
        </v-btn>
        <v-btn
          v-if="screen && stage === 'done' && receipt.action === 'RESTORE' && receipt.boardDate !== store.boardDate"
          @click="viewRestored"
        >
          查看原日期
        </v-btn>
        <v-btn
          v-if="stage === 'done' && receipt.action === 'TRASH' && Date.parse(receipt.expiresAt) > now"
          :disabled="busy"
          variant="tonal"
          @click="undo"
        >
          撤销删除
        </v-btn>
        <v-btn
          v-if="deleting || stage === 'restore'"
          :disabled="busy || !valid"
          :color="deleting ? 'error' : 'primary'"
          variant="flat"
          size="large"
          @click="submit"
        >
          {{ deleting ? '移入回收站' : review ? '已核对，单独恢复' : '确认恢复' }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import {computed, onBeforeUnmount, ref, watch} from "vue";
import {useTimestamp} from "@vueuse/core";
import {useClassworksV2Store} from "@/stores/classworksV2";
import {classworksV2Api as api, describeApiError, getAccountTokens, getClassroomScreenToken} from "@/utils/classworksV2Client";
import {getServerUrl} from "@/utils/socketClient";
import {registerScreenReloadBlocker} from "@/utils/screenReloadProtection";
import {
  independentSpace, matchesPeer, matchesReceipt, nextBeijingMidnight, pendingTrash, rememberTrash, trashOperation, trashScope, trashTargets,
} from "@/utils/homeworkTrash";

const props = defineProps({mode: {type: String, required: true}});
const emit = defineEmits(["visibility", "deleted"]);
const store = useClassworksV2Store();
const screen = computed(() => props.mode === "screen");
const enabled = computed(() => screen.value ? store.screenSession?.publicationTrash === true
  : props.mode === "teacher" && store.teacherTrashEnabled);
const spaces = computed(() => screen.value ? store.screenWorkspaces.filter(independentSpace)
  : store.teacherWorkspaces);
const scope = () => trashScope(getServerUrl(), props.mode, store.account, store.screenSession?.binding);
const identity = () => JSON.stringify([scope(), enabled.value, screen.value
  ? [getClassroomScreenToken(), store.screenSession?.binding?.credentialVersion] : [store.teacherSessionVersion, getAccountTokens().refreshToken]]);
const visible = ref(false), busy = ref(false), stage = ref("list"), error = ref("");
const selected = ref(null), target = ref(""), rows = ref([]), review = ref(null);
const receipt = ref(null), pending = ref(null), snapshot = ref(null);
const now = useTimestamp({interval: 1000});
const deleting = computed(() => stage.value === "delete");
const title = computed(() => ({
  list: "作业回收站", delete: "删除作业？", restore: review.value ? "核对后恢复" : "恢复作业？",
  damaged: "无法读取操作记录", pending: "核对上次操作", done: receipt.value?.action === "TRASH" ? "已删除作业" : "已恢复作业",
})[stage.value]);
const choices = computed(() => trashTargets(selected.value, spaces.value));
const valid = computed(() => deleting.value ? choices.value.some(s => s.id === target.value)
  : selected.value && Date.parse(selected.value.expiresAt) > now.value && spaces.value.some(s => s.id === target.value));
const entries = computed(() => rows.value.filter(row => Date.parse(row.expiresAt) > now.value &&
  spaces.value.some(space => space.id === row.workspaceId)));
watch([now, busy], () => {
  if (busy.value || !visible.value || !rows.value.length) return;
  if (entries.value.length !== rows.value.length) rows.value = entries.value;
  if (stage.value === "restore" && !valid.value) {
    selected.value = review.value = null;
    stage.value = "list";
    error.value = "恢复期限已过或班组权限已变化，请刷新回收站。";
  }
});
const remaining = computed(() => Math.floor(((deleting.value ? nextBeijingMidnight(now.value)
  : Date.parse(selected.value?.expiresAt)) - now.value) / 60000));
const expiry = value => new Date(value).toLocaleDateString("zh-CN", {
  timeZone: "Asia/Shanghai", month: "long", day: "numeric",
}) + " 00:00（北京时间）";
const beijingTime = value => new Date(value).toLocaleTimeString("zh-CN", {timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit"});
function label(row, id = row?.workspaceId) {
  const subjects = screen.value ? store.screenSession?.subjects : store.teacherSubjects;
  return [String(row?.boardDate).slice(0, 10), spaces.value.find(space => space.id === id)?.name,
    row?.subject?.name || subjects?.find(s => s.id === row?.subjectId)?.name].filter(Boolean).join(" · ");
}

let generation = 0, owner = "", key = "";
const active = version => version === generation && owner === identity() && visible.value;
const release = registerScreenReloadBlocker(store, () => visible.value);
function close() {
  generation++;
  visible.value = busy.value = false;
  selected.value = review.value = pending.value = receipt.value = snapshot.value = null;
  rows.value = [];
  error.value = target.value = "";
  stage.value = "list";
  emit("visibility", false);
}
onBeforeUnmount(() => { generation++; release(); window.removeEventListener("storage", changed); });
function changed(event) {
  const credential = screen.value ? "classworks-v2-screen-token" : "classworks-v2-refresh-token";
  if (visible.value && (owner !== identity() || event?.key === null || event?.key === credential)) close();
}
window.addEventListener("storage", changed);
watch(identity, () => {
  changed();
  if (enabled.value && !visible.value && scope()) {
    try { if (pendingTrash(localStorage, scope())) open(); } catch { /* Explain storage failures on open. */ }
  }
}, {immediate: true, flush: "post"});

function open(item) {
  if (!enabled.value || !scope() || visible.value) return;
  owner = identity();
  key = scope();
  visible.value = true;
  emit("visibility", true);
  try {
    pending.value = pendingTrash(localStorage, key);
    if (pending.value?.damagedKey) {
      stage.value = "damaged";
      return;
    }
    if (pending.value) return lookup();
  } catch {
    error.value = "浏览器未能读取上次操作记录，请检查本机存储。";
    return;
  }
  if (item) select(item);
  else load();
}
defineExpose({open});

function select(item) {
  error.value = "";
  selected.value = item;
  review.value = null;
  stage.value = item.trashId ? "restore" : "delete";
  target.value = item.workspaceId || (choices.value.length === 1 ? choices.value[0].id : "");
  if (deleting.value && !choices.value.length) error.value = "当前没有可管理的目标班组。";
}
async function load(undoId = "") {
  selected.value = review.value = null;
  const version = ++generation;
  busy.value = true;
  error.value = "";
  stage.value = "list";
  rows.value = [];
  try {
    const destinations = undoId ? spaces.value.filter(space => space.id === receipt.value.workspaceId) : spaces.value;
    const results = await Promise.allSettled(destinations.map(space => api.trashList(props.mode, space.id)));
    if (!active(version)) return;
    const failure = results.find(r => r.status === "rejected");
    if (failure) error.value = describeApiError(failure.reason, "部分班组加载失败，请刷新。");
    rows.value = results.flatMap(r => Array.isArray(r.value) ? r.value : [])
      .sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt));
    if (undoId) {
      const item = entries.value.find(row => row.trashId === undoId);
      if (item) select(item);
      else if (!failure) error.value = "该作业已恢复或已过期。";
    }
  } finally { if (active(version)) busy.value = false; }
}
function undo() { load(receipt.value.trashId); }
function viewRestored() {
  const day = receipt.value.boardDate;
  close();
  store.setBoardDate(day);
}

async function refresh(op, confirmed = false) {
  const version = generation;
  const results = await Promise.allSettled([
    store.refreshAfterTrash(op, {confirmed}),
    !screen.value && store.refreshTeacherLists(),
  ]);
  if (!confirmed || !active(version) || stage.value !== "done") return;
  const failed = screen.value ? store.feedLoadError : store.teacherHistoryError || store.teacherActionsError;
  if (failed || results.some(result => result.status === "rejected")) {
    error.value = "操作已完成，列表暂未更新，请稍后刷新。";
  }
}
function finish(op, result) {
  if (!matchesReceipt(op, result)) throw new Error("回执与请求不一致，请重新查询。");
  localStorage.removeItem(key + op.clientRequestId);
  receipt.value = result;
  pending.value = selected.value = review.value = snapshot.value = null;
  stage.value = "done";
  if (screen.value && op.action === "TRASH") emit("deleted", op.publicationId);
  void refresh(op, true);
}
function forgetDamaged() {
  localStorage.removeItem(pending.value.damagedKey);
  close();
}
function acknowledge() {
  localStorage.removeItem(key + pending.value.clientRequestId);
  refresh(pending.value);
  close();
}
async function lookup(acknowledged = false) {
  const previous = snapshot.value;
  const version = ++generation, op = pending.value;
  stage.value = "pending";
  busy.value = true;
  error.value = "";
  snapshot.value = null;
  try {
    const result = await api.trashReceipt(props.mode, op.clientRequestId);
    if (active(version)) finish(op, result);
  } catch (e) {
    if (!active(version)) return;
    if (e.response?.data?.code === "HOMEWORK_TRASH_NOT_FOUND") {
      try {
        const board = await (screen.value ? api.classroomScreenFeed(op.boardDate) : api.feed([op.workspaceId], op.boardDate));
        if (!active(version)) return;
        snapshot.value = board.items.filter(item => item.subjectId === op.subjectId &&
          item.targets?.some(t => t.workspaceId === op.workspaceId));
        if (acknowledged && previous) {
          const revisions = items => JSON.stringify(items.map(item => [item.id, item.revision]).sort(([a], [b]) => a.localeCompare(b)));
          if (revisions(previous) === revisions(snapshot.value)) acknowledge();
          else error.value = "作业板已有变化，请再次核对。";
        }
      } catch { if (active(version)) error.value = "暂时无法核对作业板，请稍后查询。"; }
    } else error.value = describeApiError(e, "回执查询失败，请检查网络。");
  } finally { if (active(version)) busy.value = false; }
}

async function compare(op, details, version) {
  review.value = null;
  try {
    if (!details?.reviewToken || !Array.isArray(details.current)) throw new Error();
    const items = await Promise.all(details.current.map(peer => store.latestPublication(peer.id, props.mode)));
    if (!active(version)) return;
    if (!items.every((item, i) => matchesPeer(op, details.current[i], item))) throw new Error();
    review.value = {items, token: details.reviewToken};
  } catch {
    if (!active(version)) return;
    await load();
    if (active(version + 1) && !error.value) error.value = "作业内容已变化或无法核对，请重新选择。";
  }
}
async function submit() {
  const version = generation;
  if (busy.value || !valid.value || !active(version)) return;
  error.value = "";
  busy.value = true;
  let op;
  try {
    if (navigator.onLine === false) throw new Error("请联网后再操作。");
    if (screen.value) {
      const session = await api.classroomScreenSession();
      if (!active(version)) return;
      if (session.publicationTrash !== true || session.binding.credentialVersion !== store.screenSession?.binding?.credentialVersion ||
        trashScope(getServerUrl(), props.mode, null, session.binding) !== key ||
        !session.workspaces.some(space => space.id === target.value && independentSpace(space))) throw new Error("大屏权限已变化，请刷新。");
    }
    if (!valid.value) throw new Error("恢复期限已过或班组权限已变化，请刷新回收站。");
    op = trashOperation(selected.value, target.value, globalThis.crypto.randomUUID());
    rememberTrash(localStorage, key, op);
  } catch (e) {
    if (active(version)) {
      error.value = describeApiError(e, "无法核对权限或保存请求号，未发送操作。");
      busy.value = false;
    }
    return;
  }
  try {
    const result = await api.changeTrash(props.mode, op, review.value?.token);
    if (active(version)) finish(op, result);
  } catch (e) {
    if (!active(version)) return;
    const {status, data} = e.response || {};
    if (data?.code && [400, 401, 403, 404, 409, 410, 422, 428].includes(status)) {
      localStorage.removeItem(key + op.clientRequestId);
      if (status === 401) {
        error.value = "登录已失效，请重新登录后核对。";
        return;
      }
      if (op.action === "RESTORE" && data.code === "HOMEWORK_TRASH_CONFLICT") {
        refresh(op);
        await compare(op, data.details, version);
        return;
      }
      refresh(op);
      await load();
      if (active(version + 1) && !error.value) error.value = describeApiError(e, "作业已变化，请刷新后重新选择。");
    } else {
      pending.value = op;
      stage.value = "pending";
      error.value = "没有收到有效回执，请查询操作结果。";
    }
  } finally { if (active(version)) busy.value = false; }
}
</script>

<style scoped>
.trash { overflow-wrap: anywhere; }
.copy { white-space: pre-wrap; padding: 12px 0; }
.comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; }
@media (max-width: 540px) {
  .comparison { grid-template-columns: 1fr; }
}
</style>
