<template>
  <v-card class="rounded-xl">
    <v-card-title class="pa-5">
      归档学期 · 批量更正
    </v-card-title>
    <v-card-text class="px-5 pb-5">
      <p
        v-if="target"
        class="mb-3"
      >
        {{ catalog.school.name }} · {{ target.name }}（已归档） · 当前启用：{{ activeTerm?.name || '无' }}
      </p>
      <v-alert
        v-if="notice"
        :type="statusType"
        variant="tonal"
        class="mb-3"
        role="status"
      >
        {{ notice }}
      </v-alert>
      <v-select
        v-model="gradeId"
        :items="grades"
        item-title="label"
        item-value="id"
        label="目标年级"
        :disabled="busy || !catalog || !!pending"
        @update:model-value="clearReview"
      />
      <v-file-input
        accept="application/json,.json"
        label="打开旧组织 JSON"
        :disabled="busy || !catalog || !!pending"
        @update:model-value="loadFile"
      />
      <template v-if="file">
        <p class="mb-3">
          文件年级：{{ file.grade.name }}（{{ file.grade.code }}）。
          默认补充。仅勾选的班级科目或教学班来源可按表替换。
        </p>
        <v-select
          v-for="choice in unmarkedRules"
          :key="choice.key"
          v-model="choice.rule.isCompulsory"
          :items="compulsoryOptions"
          :label="choice.label"
          :disabled="busy || !!pending"
          @update:model-value="clearReview"
        />
        <v-checkbox
          v-for="(row, index) in file.administrativeClasses"
          :key="`class-${index}`"
          v-model="row.replaceSubjectRules"
          :label="`按表替换 ${row.name}（${row.code}）的科目规则`"
          :disabled="busy || !!pending"
          hide-details
          @update:model-value="clearReview"
        />
        <v-checkbox
          v-for="(row, index) in file.courseGroups"
          :key="`group-${index}`"
          v-model="row.replaceSources"
          :label="`按表替换 ${row.name}（${row.code}）的来源班`"
          :disabled="busy || !!pending"
          hide-details
          @update:model-value="clearReview"
        />
      </template>
      <v-table
        v-if="review"
        density="compact"
        class="mt-3"
      >
        <thead><tr><th>对象</th><th>更正前</th><th>更正后</th><th>影响</th></tr></thead>
        <tbody>
          <tr
            v-for="(row, index) in visibleChanges"
            :key="index"
          >
            <td>{{ row.object }}</td>
            <td>{{ row.current || '—' }}</td>
            <td>{{ row.after || '—' }}</td>
            <td>{{ row.message || actionName(row.action) }}</td>
          </tr>
        </tbody>
      </v-table>
      <div class="d-flex flex-wrap ga-2 mt-3">
        <v-btn
          v-if="pending"
          :loading="busy"
          @click="verify"
        >
          只读核对原回执
        </v-btn>
        <v-btn
          v-if="pending && canRetry"
          :disabled="busy"
          @click="submit(pending)"
        >
          按原编号重试
        </v-btn>
        <template v-if="!pending">
          <v-btn
            variant="tonal"
            :disabled="!file || gradeId === null || unmarkedRules.some(choice => choice.rule.isCompulsory === null)"
            :loading="busy"
            @click="preview"
          >
            预览更正
          </v-btn>
          <v-btn
            color="primary"
            :disabled="busy || !confirmed"
            @click="save"
          >
            确认更正 {{ writeCount }} 项
          </v-btn>
        </template>
      </div>
      <p class="mt-3">
        教师历史直接访问可在 NPEduConsole 的「学期管理 → 批量更正」单独办理。
      </p>
    </v-card-text>
  </v-card>
</template>

<script setup>
import {computed, onMounted, onUnmounted, ref, watch} from "vue";
import {classworksV2Api, describeApiError} from "@/utils/classworksV2Client";
import {readLegacyOrganizationFile} from "@/utils/legacyOrganizationFile.js";

const props = defineProps({schoolId: {type: String, required: true}, termId: {type: String, required: true}});
const emit = defineEmits(['dirty']);
const catalog = ref(null), gradeId = ref(null), file = ref(null);
const review = ref(null), confirmed = ref(null), pending = ref(null), canRetry = ref(false);
const busy = ref(false), notice = ref(""), statusType = ref("info");
let closed = false;
onUnmounted(() => { closed = true; emit('dirty', false); });
watch(file, current => emit('dirty', Boolean(current)), {flush: 'sync'});
const compulsoryOptions = [{title: '必修', value: true}, {title: '选修', value: false}];
const unmarkedRules = computed(() => (file.value?.administrativeClasses || []).flatMap(row => row.subjectRules
  .filter(rule => rule.needsChoice).map(rule => ({key: `${row.code}:${rule.subjectCode}`, rule,
    label: `${row.name} · ${rule.subjectCode}：请选择必修或选修`}))));

const target = computed(() => catalog.value?.terms.find(term => term.id === props.termId));
const activeTerm = computed(() => catalog.value?.terms.find(term => term.status === "ACTIVE"));
const grades = computed(() => [
  ...(catalog.value?.grades || []).map(grade => ({...grade, label: `${grade.name}（${grade.code}）`})),
  {id: "", label: "补录文件所列的新年级"},
]);
const visibleChanges = computed(() => (review.value?.changes || []).filter(row => row.action !== "KEEP"));
const writeCount = computed(() => visibleChanges.value.filter(row => ["ADD", "CHANGE", "REMOVE"].includes(row.action)).length);
const actionName = action => ({ADD: "新增", CHANGE: "更正", REMOVE: "移除", BLOCK: "阻断"})[action] || action;

function status(message, type = "info") {
  notice.value = message;
  statusType.value = type;
}

function clearReview() {
  review.value = null;
  confirmed.value = null;
  status("");
}

async function run(action) {
  if (busy.value || closed) return;
  busy.value = true;
  try {
    await action();
  } catch (error) {
    if (closed) return;
    if (error?.response?.status === 403) {
      catalog.value = null;
      file.value = null;
      clearReview();
    }
    status(describeApiError(error, error.message || "无法办理归档学期更正。"), "error");
  } finally {
    busy.value = false;
  }
}

onMounted(() => run(async () => {
  const data = await classworksV2Api.archivedOrganizationCatalog(props.schoolId, props.termId);
  if (!closed) catalog.value = data;
}));

const value = data => typeof data === "string" ? data.trim() : undefined;
const code = data => value(data)?.toUpperCase() || "";
const flag = data => typeof data === "boolean" ? data : undefined;
const rows = data => Array.isArray(data) ? data : [];

function readOrganization(document) {
  const {school, term, grade} = document || {};
  if (!grade || !code(grade.code) || !value(grade.name)) throw new Error("文件缺少年级代码或名称。");
  return {
    grade: {code: code(grade.code), name: value(grade.name), sortOrder: Number.isInteger(grade.sortOrder) ? grade.sortOrder : 0},
    declaration: {
      schoolId: value(school?.id), schoolCode: value(school?.code), schoolName: value(school?.name),
      termId: value(term?.id), termName: value(term?.name), academicYear: term?.academicYear, semester: term?.semester,
      gradeCode: code(grade.code), gradeName: value(grade.name),
    },
    subjects: rows(document.subjects).map((row, index) => ({
      code: code(row?.code), name: value(row?.name), category: value(row?.category), sortOrder: row?.sortOrder ?? index,
    })),
    administrativeClasses: rows(document.administrativeClasses).map(row => ({
      code: code(row?.code), name: value(row?.name), isStudentSelectable: flag(row?.isStudentSelectable), replaceSubjectRules: false,
      subjectRules: Object.entries(row?.subjectRules || {}).map(([subjectCode, raw]) => {
        const deliveryMode = code(typeof raw === "string" ? raw : raw?.deliveryMode);
        const needsChoice = typeof raw === "object" && raw !== null && deliveryMode === "ADMIN_CLASS" && flag(raw.isCompulsory) === undefined;
        return {subjectCode: code(subjectCode), deliveryMode, needsChoice,
          isCompulsory: needsChoice ? null : flag(raw?.isCompulsory) ?? deliveryMode === "ADMIN_CLASS"};
      }),
    })),
    courseGroups: rows(document.courseGroups).map(row => ({
      code: code(row?.code), name: value(row?.name), subjectCode: code(row?.subject), isStudentSelectable: flag(row?.isStudentSelectable),
      replaceSources: false, sourceClassCodes: rows(row?.sourceClasses).map(code),
    })),
  };
}

function loadFile(selection) {
  const selected = Array.isArray(selection) ? selection[0] : selection;
  clearReview();
  if (!selected) { file.value = null; return; }
  return run(async () => {
    const parsed = await readLegacyOrganizationFile(selected);
    if (!closed) file.value = readOrganization(parsed);
  });
}

function preview() {
  return run(async () => {
    clearReview();
    if (unmarkedRules.value.some(choice => choice.rule.isCompulsory === null)) return;
    const grade = catalog.value.grades.find(row => row.id === gradeId.value);
    const fileGrade = file.value.grade;
    if (grade && grade.code !== fileGrade.code || !grade && catalog.value.grades.some(row => row.code === fileGrade.code)) {
      status(`所选目标：${grade ? `${grade.name}（${grade.code}）` : "补录新年级"}；文件声明：${fileGrade.name}（${fileGrade.code}）。请选择匹配年级或换文件。`, "warning");
      return;
    }
    const draft = {...JSON.parse(JSON.stringify(file.value)), termId: props.termId, termStatus: "ARCHIVED",
      archivedCorrection: true, targetGradeId: grade?.id};
    const result = await classworksV2Api.previewArchivedOrganization(props.schoolId, draft);
    if (closed) return;
    review.value = result;
    if (result.canApply && writeCount.value > 0) confirmed.value = {draft, version: result.version, evidence: result.evidence};
    else status(result.canApply ? "与服务器现状一致。" : "请核对阻断项。", result.canApply ? "info" : "warning");
  });
}

function save() {
  const expected = confirmed.value;
  if (!expected || pending.value || busy.value) return;
  pending.value = {...expected.draft, expectedVersion: expected.version, expectedEvidence: expected.evidence, requestId: window.crypto.randomUUID()};
  return submit(pending.value);
}

function accept(receipt) {
  if (receipt.requestId !== pending.value.requestId || receipt.termId !== props.termId || receipt.termStatus !== "ARCHIVED")
    throw new Error("回执与本次归档更正不匹配，请重新核对。");
  pending.value = null;
  file.value = null;
  clearReview();
  status(`服务器已确认归档更正：${receipt.administrativeClasses.length} 个行政班、${receipt.courseGroups.length} 个教学班。`, "success");
}

function submit(request) {
  return run(async () => {
    canRetry.value = false;
    let result;
    try { result = await classworksV2Api.commitArchivedOrganization(props.schoolId, request); }
    catch (error) {
      const http = error?.response?.status;
      if (!http || http === 408 || http >= 500) {
        if (!closed) await lookup();
        return;
      }
      pending.value = null;
      clearReview();
      throw error;
    }
    if (closed) return;
    if (result.receipt) accept(result.receipt);
    else {
      pending.value = null;
      confirmed.value = null;
      review.value = result.preview;
      status("本次零写入。请重新预览并核对当前差异。", "warning");
    }
  });
}

function verify() { return run(lookup); }
async function lookup() {
  if (!pending.value) return;
  try {
    const receipt = await classworksV2Api.archivedOrganizationReceipt(props.schoolId, pending.value.requestId);
    if (!closed) accept(receipt);
  } catch (error) {
    if (closed) return;
    if (error?.response?.status !== 404) throw error;
    canRetry.value = true;
    status("暂未找到原回执。可继续只读查询，或按相同编号重试。", "warning");
  }
}
</script>
