<template>
  <v-card class="rounded-xl">
    <v-card-title>{{ baseline?.classroom.name ?? "行政班授课规则" }}</v-card-title>
    <v-card-subtitle v-if="baseline">
      {{ baseline.term.name }} · {{ termLabel[baseline.term.status] }} · {{ baseline.classroom.code }}
    </v-card-subtitle>
    <v-card-text>
      <v-alert
        v-if="message"
        :type="messageType"
        variant="tonal"
        class="mb-3"
        style="white-space: pre-line"
      >
        {{ message }}
      </v-alert>
      <div
        v-if="baseline"
        class="d-flex flex-wrap ga-2 mb-2"
      >
        <v-btn
          v-if="archived && !editArchived"
          :disabled="busy || !baseline.classroom.isActive"
          @click="editArchived = true"
        >
          更正安排
        </v-btn>
        <v-btn
          variant="tonal"
          :disabled="busy || Boolean(pending)"
          @click="run(refresh)"
        >
          刷新并核对
        </v-btn>
      </div>
      <template v-if="baseline">
        <div
          v-if="editable"
          class="d-flex flex-wrap align-start ga-2 my-3"
        >
          <v-select
            v-model="preset"
            :items="presets"
            label="快速预设"
            density="compact"
            hide-details
          />
          <v-select
            v-if="fixedCount"
            v-model="fixed"
            :items="electives"
            label="定班科目"
            density="compact"
            hide-details
            multiple
          />
          <v-btn
            variant="tonal"
            :disabled="preset === 'custom'"
            @click="applyPreset"
          >
            应用预设
          </v-btn>
        </div>
        <v-text-field
          v-model="filter"
          label="筛选学科"
          density="compact"
          clearable
          class="mt-2"
        />
        <p class="mb-3">
          整表 {{ baseline.rows.length }} 科 · 改动 {{ changes.length }} 科。新开科建议基础科目为必修，其余为选修。
        </p>
        <div
          v-for="row in visible"
          :key="row.subjectId"
          class="class-rule-row rounded-lg border pa-3 mb-2"
          :data-subject-id="row.subjectId"
        >
          <div>
            <strong>{{ row.name }}</strong>
            <div class="text-caption">
              {{ row.code }} · {{ describe(row) }}
            </div>
          </div>
          <v-select
            :model-value="draft[row.subjectId]?.mode"
            :items="modes"
            :label="row.name + '授课方式'"
            density="compact"
            hide-details
            :disabled="!editable"
            @update:model-value="modeChanged(row, $event)"
          />
          <v-checkbox
            :model-value="draft[row.subjectId]?.compulsory"
            :label="row.name + '必修'"
            :disabled="!editable || draft[row.subjectId]?.mode === 'NOT_OFFERED'"
            density="compact"
            hide-details
            @update:model-value="updateChoice(row, {compulsory: $event})"
          />
          <div
            v-if="related(row)"
            class="text-body-2"
          >
            {{ related(row) }}
          </div>
          <div
            v-if="compares[row.subjectId]"
            class="text-body-2 text-warning"
          >
            {{ compares[row.subjectId] }}
          </div>
        </div>
      </template>
      <v-alert
        v-if="conflicts.length"
        type="warning"
        variant="tonal"
        class="my-3"
      >
        这些科目双方均修改过，请逐项决定是否保留草稿。
        <div
          v-for="change in conflicts"
          :key="change.subjectId"
          class="d-flex flex-wrap align-center ga-2 mt-2"
        >
          <span>{{ change.text }}</span>
          <v-btn
            size="small"
            :disabled="busy"
            @click="resolveConflict(change, false)"
          >
            采用学校当前值
          </v-btn>
          <v-btn
            size="small"
            variant="outlined"
            :disabled="busy"
            @click="resolveConflict(change, true)"
          >
            保留我的写法
          </v-btn>
        </div>
      </v-alert>
      <v-alert
        v-if="preview"
        data-testid="class-rules-preview"
        :type="preview.issues.length ? 'warning' : 'info'"
        variant="tonal"
        class="my-3"
      >
        <strong>整班预览 · {{ preview.changes.length }} 科调整</strong>
        <div
          v-for="row in preview.changes"
          :key="row.subjectId"
        >
          {{ name(row.subjectId) }}：{{ describe(baseline.rows.find(item => item.subjectId === row.subjectId)) }} → {{ describe(row) }}
        </div>
        <div
          v-for="issue in [...preview.issues, ...preview.notices]"
          :key="issue.subjectId + issue.code + issue.message"
          class="my-2"
        >
          {{ name(issue.subjectId) }} · {{ issue.message }}
          <v-btn
            v-if="issue.action === 'COURSE_GROUPS'"
            size="small"
            variant="outlined"
            @click="emit('groups', issue.subjectId)"
          >
            查看走班教学班
          </v-btn>
          <v-btn
            v-if="issue.action === 'TEACHING'"
            size="small"
            variant="outlined"
            :href="teachingUrl"
            target="_blank"
            rel="noopener"
          >
            查看任课分配
          </v-btn>
        </div>
        <v-checkbox
          v-for="link in preview.removals"
          :key="link.groupId"
          v-model="confirmed"
          :value="link.groupId"
          :disabled="busy || Boolean(pending)"
          :label="removalText(link)"
          hide-details
        />
        <v-checkbox
          v-if="preview.clearsClass"
          v-model="confirmClear"
          label="确认清空本班的全部授课规则"
          :disabled="busy || Boolean(pending)"
          hide-details
        />
      </v-alert>
      <div
        v-if="baseline"
        class="d-flex flex-wrap ga-2 my-2"
      >
        <v-btn
          v-if="pending"
          color="primary"
          :loading="busy"
          @click="run(verify)"
        >
          核对本次回执
        </v-btn>
        <v-btn
          v-if="pending && observation"
          variant="tonal"
          :disabled="busy"
          @click="run(retry)"
        >
          按原编号重试
        </v-btn>
        <v-btn
          v-else-if="!pending && preview?.canApply"
          color="primary"
          :disabled="busy || !confirmedAll"
          @click="run(save)"
        >
          确认保存整班规则
        </v-btn>
        <v-btn
          v-else-if="!pending"
          color="primary"
          :disabled="!editable || !changes.length"
          @click="run(review)"
        >
          预览 {{ changes.length }} 科调整
        </v-btn>
      </div>
      <v-btn
        v-else
        variant="tonal"
        :loading="busy"
        @click="run(refresh)"
      >
        读取整班规则
      </v-btn>
    </v-card-text>
  </v-card>
</template>

<script setup>
import {computed, onScopeDispose, ref, watch} from "vue";
import {classworksV2Api as api, describeApiError} from "@/utils/classworksV2Client";
import {buildSubjectRulePreset} from "@/utils/academicStructure";
import {randomRequestId} from "@/utils/randomRequestId";

const props = defineProps({schoolId: {type: String, required: true}, termId: {type: String, required: true},
  classId: {type: String, required: true}, active: {type: Boolean, default: false}});
const emit = defineEmits(["saved", "groups", "dirty"]);
const termLabel = {ACTIVE: "启用中", DRAFT: "草稿", ARCHIVED: "已归档"};
const modes = [{title: "随行政班", value: "ADMIN_CLASS"}, {title: "走班教学", value: "COURSE_GROUP"}, {title: "本班不开设", value: "NOT_OFFERED"}];
const presets = [{title: "完全自定义", value: "custom"}, {title: "核心科目随班，其余走班", value: "all-walking"},
  {title: "单科定班", value: "single-fixed"}, {title: "三科完全定班", value: "triple-fixed"},
  {title: "全部科目随行政班", value: "all-fixed"}];
const baseline = ref(null), draft = ref({}), preview = ref(null), pending = ref(null), observation = ref(null);
const busy = ref(false), editArchived = ref(false), filter = ref(""), message = ref(""), messageType = ref("info");
const preset = ref("custom"), fixed = ref([]), confirmed = ref([]), confirmClear = ref(false), confirmedRows = ref([]);
const conflicts = ref([]), compares = ref({});
const pendingByClass = new Map();
const lastRequirement = new Map();
let generation = 0;

const choice = ({subjectId, mode, compulsory}) => ({subjectId, mode, compulsory: mode !== "NOT_OFFERED" && compulsory});
const same = (left, right) => left?.mode === right?.mode && left?.compulsory === right?.compulsory;
const rows = () => (baseline.value?.rows ?? []).map(row => choice(draft.value[row.subjectId]));
const changes = computed(() => rows().filter((row, index) => !same(row, baseline.value.rows[index])));
watch(() => changes.value.length > 0 || Boolean(pending.value), dirty => emit('dirty', dirty));
const archived = computed(() => baseline.value?.term.status === "ARCHIVED");
const editable = computed(() => baseline.value?.classroom.isActive && (!archived.value || editArchived.value) &&
  !busy.value && !pending.value && !conflicts.value.length);
const first = computed(() => new Map((baseline.value?.rows ?? []).map(row => [row.subjectId, row])));
const visible = computed(() => (baseline.value?.rows ?? []).filter(row =>
  (row.name + row.code).toLowerCase().includes((filter.value ?? "").trim().toLowerCase())));
const electives = computed(() => (baseline.value?.rows ?? []).filter(row => row.category !== "CORE")
  .map(row => ({value: row.subjectId, title: row.name})));
const fixedCount = computed(() => preset.value === "single-fixed" ? 1 : preset.value === "triple-fixed" ? 3 : 0);
const confirmedAll = computed(() => preview.value?.removals.every(link => confirmed.value.includes(link.groupId)) &&
  (!preview.value?.clearsClass || confirmClear.value));
const teachingUrl = computed(() => "/classworks-admin?" + new URLSearchParams({section: "teachers", school: props.schoolId, term: props.termId}));
const keyFor = scope => [scope.schoolId, scope.termId, scope.classId].join("/");
const name = id => first.value.get(id)?.name ?? id;
const describe = row => row?.mode === "NOT_OFFERED" ? "不开设" :
  (modes.find(item => item.value === row?.mode)?.title ?? "待核对") + (row?.compulsory ? " · 必修" : " · 选修");

function related(row) {
  return [...row.groups.map(group => group.name + "（" + group.code + "）" + (!group.scopeValid ? " · 来源归属异常" :
    !group.isActive ? " · 已停用" : group.isStudentSelectable ? "" : " · 不可自选")),
  ...row.assignments.filter(item => item.isActive).map(item => item.teacherName + (item.position === "PRIMARY" ? " · 主讲" : " · 协同"))].join("；");
}

function removalText(link) {
  const rest = link.remainingSources.length ? link.remainingSources.map(item => item.name).join("、") + "仍为来源" : "将无其他来源";
  return "从" + link.groupName + (link.isActive ? "" : "（已停用）") + "移除" + baseline.value.classroom.name + "；" + rest;
}

function notify(text, type = "info") {
  message.value = text;
  messageType.value = type;
}

function clearPreview() {
  preview.value = null;
  confirmed.value = [];
  confirmClear.value = false;
}

function bind(current, choices = current.rows.map(choice)) {
  if (current.term.status !== baseline.value?.term.status) editArchived.value = false;
  baseline.value = current;
  draft.value = Object.fromEntries(choices.map(row => [row.subjectId, row]));
  clearPreview();
}

function updateChoice(row, change) {
  draft.value[row.subjectId] = {...draft.value[row.subjectId], ...change};
  clearPreview();
}

function modeChanged(row, mode) {
  const existing = draft.value[row.subjectId];
  if (existing.mode !== "NOT_OFFERED") lastRequirement.set(row.subjectId, existing.compulsory);
  const compulsory = lastRequirement.get(row.subjectId) ?? row.category === "CORE";
  updateChoice(row, {mode, compulsory});
}

function applyPreset() {
  try {
    const result = buildSubjectRulePreset(baseline.value.rows.map(row => ({id: row.subjectId, category: row.category})), preset.value, fixed.value);
    for (const row of baseline.value.rows) if (result[row.subjectId]) modeChanged(row, result[row.subjectId]);
    notify("预设已写入草稿，可逐科调整授课方式和必修属性。");
  } catch (error) { notify(error.message, "warning"); }
}

function merge(current) {
  const previous = first.value, saved = draft.value;
  const previousConflicts = new Map(conflicts.value.map(row => [row.subjectId, row]));
  const notes = {}, disputed = [];
  const values = current.rows.map(row => {
    const original = previous.get(row.subjectId), mine = saved[row.subjectId] && choice(saved[row.subjectId]);
    if (!original) { notes[row.subjectId] = "学校新增了此科，请核对。"; return choice(row); }
    if (!same(original, row) || related(original) !== related(row) || JSON.stringify(original.groups) !== JSON.stringify(row.groups)) {
      notes[row.subjectId] = "原安排 " + describe(original) + " / " + (related(original) || "无关联") +
        "；学校当前 " + describe(row) + " / " + (related(row) || "无关联");
    }
    if (!mine || same(mine, original)) return choice(row);
    if ((!same(row, original) || previousConflicts.has(row.subjectId)) && !same(row, mine)) {
      disputed.push({subjectId: row.subjectId, mine, current: choice(row),
        text: row.name + "：原值 " + describe(original) + "，当前 " + describe(row) + "，草稿 " + describe(mine)});
    }
    return mine;
  });
  const currentIds = new Set(current.rows.map(row => row.subjectId));
  const removed = [...previous.values()].filter(row => !currentIds.has(row.subjectId)).map(row => row.name);
  bind(current, values);
  compares.value = notes;
  conflicts.value = disputed;
  if (removed.length) notify("学校已移除科目 " + removed.join("、") + "。其他科目草稿已保留，请重新预览。", "warning");
}

function resolveConflict(conflict, keep) {
  draft.value[conflict.subjectId] = keep ? conflict.mine : conflict.current;
  conflicts.value = conflicts.value.filter(row => row !== conflict);
}

async function run(action) {
  if (busy.value || !props.schoolId || !props.termId || !props.classId) return;
  const scope = {schoolId: props.schoolId, termId: props.termId, classId: props.classId}, token = generation;
  const active = () => generation === token;
  busy.value = true;
  try { await action({...scope, key: keyFor(scope), active}); }
  catch (error) {
    if (!active()) return;
    if (error.response?.status === 401 || error.response?.status === 403 && error.response.data?.code === "SCHOOL_ADMIN_REQUIRED") {
      pendingByClass.delete(keyFor(scope));
      baseline.value = preview.value = pending.value = observation.value = null;
      draft.value = compares.value = {};
      conflicts.value = [];
    }
    notify(describeApiError(error, "暂时无法核对整班授课规则。"), "warning");
  } finally { if (active()) busy.value = false; }
}

async function refresh(scope) {
  const current = await api.classSubjectRules(scope.schoolId, scope.classId, scope.termId);
  if (!scope.active()) return;
  if (baseline.value && baseline.value.version !== current.version) {
    notify("已读取学校当前安排。请核对变化，再重新预览。");
    merge(current);
  } else if (!baseline.value) bind(current);
}

async function review(scope) {
  const input = {termId: baseline.value.term.id, baselineVersion: baseline.value.version, rows: rows(), editArchived: editArchived.value};
  const response = await api.previewClassSubjectRules(scope.schoolId, scope.classId, input);
  if (!scope.active()) return;
  if (response.state === "STALE") {
    notify("方案依据已变化，原草稿已保留，请重新核对。", "warning");
    merge(response.current);
  } else {
    preview.value = response;
    confirmedRows.value = input.rows;
    notify("");
  }
}

function save(scope) {
  const request = {termId: baseline.value.term.id, baselineVersion: baseline.value.version, rows: confirmedRows.value,
    editArchived: editArchived.value, previewVersion: preview.value.version, requestId: randomRequestId(),
    confirmedSourceIds: [...confirmed.value], confirmClear: confirmClear.value};
  pending.value = request;
  pendingByClass.set(scope.key, {request, baseline: baseline.value});
  return submit(scope, request);
}

async function submit(scope, request) {
  observation.value = null;
  try {
    const result = await api.replaceAdministrativeClassSubjectRules(scope.schoolId, scope.classId, request);
    if (!scope.active()) return;
    pending.value = null;
    pendingByClass.delete(scope.key);
    if (result.state === "APPLIED") finish(result.receipt, result.current);
    else {
      notify("本次零写入。请核对现在的科目和关联，再预览。", "warning");
      merge(result.current);
    }
  } catch (error) {
    if (!scope.active()) return;
    const status = error.response?.status;
    if (status && status !== 408 && status < 500) { pending.value = null; pendingByClass.delete(scope.key); throw error; }
    await verify(scope);
  }
}

async function verify(scope) {
  const request = pending.value;
  let receipt;
  try { receipt = await api.classSubjectRuleReceipt(scope.schoolId, scope.classId, request.requestId); }
  catch (error) { if (error.response?.data?.code !== "CLASS_RULE_RECEIPT_NOT_FOUND") throw error; }
  const current = await api.classSubjectRules(scope.schoolId, scope.classId, scope.termId);
  if (!scope.active()) return;
  if (receipt) { pending.value = null; pendingByClass.delete(scope.key); finish(receipt, current); }
  else {
    if (!baseline.value) bind(pendingByClass.get(scope.key).baseline, request.rows);
    merge(current);
    observation.value = current;
    const actual = new Map(current.rows.map(row => [row.subjectId, row]));
    const sameNow = current.rows.length === request.rows.length && request.rows.every(row => same(row, actual.get(row.subjectId))) &&
      !current.rows.some(row => row.groups.some(item => request.confirmedSourceIds.includes(item.id)));
    notify(sameNow ? "服务器现状与提交一致，暂未找到本账号的保存回执。"
      : "暂未找到本账号回执，服务器现状与提交不同。", "warning");
  }
}

async function retry(scope) {
  const operation = pendingByClass.get(scope.key);
  if (!operation || !observation.value) return;
  bind(operation.baseline, operation.request.rows);
  await submit(scope, operation.request);
}

function finish(receipt, current) {
  bind(current);
  lastRequirement.clear();
  compares.value = {};
  const actual = new Map(current.rows.map(row => [row.subjectId, row]));
  notify(["已确认本账号的整班规则保存回执。", ...receipt.changes.map(row => name(row.subjectId) + "：当时保存 " +
    describe(row) + "，学校当前 " + describe(actual.get(row.subjectId)))].join("\n"), "success");
  emit("saved");
}

watch(() => [props.schoolId, props.termId, props.classId], () => {
  generation++;
  baseline.value = preview.value = observation.value = null;
  draft.value = compares.value = {};
  conflicts.value = [];
  busy.value = false;
  editArchived.value = false;
  pending.value = pendingByClass.get(keyFor(props))?.request ?? null;
  lastRequirement.clear();
  preset.value = "custom";
  fixed.value = [];
  notify("");
  if (props.active) void run(pending.value ? verify : refresh);
}, {immediate: true, flush: "sync"});
watch(() => props.active, active => { if (active) void run(pending.value ? verify : refresh); });
onScopeDispose(() => { generation++; emit('dirty', false); });
</script>

<style scoped>
.class-rule-row {
  display: grid;
  grid-template-columns: minmax(100px, .8fr) minmax(140px, 1fr) minmax(110px, .6fr) minmax(130px, 1.3fr);
  align-items: start;
  gap: 8px;
}
@media (max-width: 940px) {
  .class-rule-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
}
</style>
