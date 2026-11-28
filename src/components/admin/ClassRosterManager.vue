<template>
  <v-card class="rounded-xl class-roster-manager">
    <v-card-title>班级学生名单</v-card-title>
    <v-card-text>
      <p class="mb-4">
        维护学生学号、姓名和顺序。名单变动不会删除历史考勤。
      </p>
      <v-alert
        v-if="error"
        type="error"
        class="mb-3"
      >
        {{ error }}
      </v-alert>
      <v-alert
        v-if="message"
        type="success"
        class="mb-3"
      >
        {{ message }}
      </v-alert>
      <v-row>
        <v-col
          cols="12"
          md="6"
        >
          <v-select
            :model-value="gradeId"
            :items="structure.grades"
            item-title="name"
            item-value="id"
            label="年级"
            :disabled="busy || loading"
            @update:model-value="chooseGrade"
          />
        </v-col>
        <v-col
          cols="12"
          md="6"
        >
          <v-select
            :model-value="classId"
            :items="classes"
            item-title="name"
            item-value="id"
            label="行政班"
            :disabled="busy || loading"
            @update:model-value="chooseClass"
          />
        </v-col>
      </v-row>
      <v-btn
        v-if="!classStopped"
        :disabled="busy || loading"
        variant="text"
        @click="reload"
      >
        重新载入
      </v-btn>
      <v-progress-linear
        v-if="loading"
        indeterminate
      />
      <v-alert
        v-if="needsCheck && !loading"
        type="warning"
        variant="tonal"
        class="my-3"
      >
        <div v-if="classStopped">
          该班已停用，名单草稿已保留。重新启用后可核对原班并继续。
        </div>
        <div v-else-if="currentRoster">
          已读到最新名单。核对下面的差异，再预览本次要保存的修改。
        </div>
        <div v-else>
          草稿已保留。先读取该班的当前名单，核对后再决定是否保存。
        </div>
        <v-btn
          variant="text"
          :disabled="busy"
          @click="checkCurrent"
        >
          {{ classStopped ? '核对班级状态和名单' : '核对服务器名单' }}
        </v-btn>
        <template v-if="currentRoster">
          <div
            v-for="change in remoteChanges"
            :key="change.id"
            class="my-3"
          >
            <div>服务器当前：{{ change.serverLabel }}</div>
            <div>我的草稿：{{ change.draftLabel }}</div>
            <template v-if="!change.matches">
              <v-btn
                size="small"
                @click="adoptServerRow(change.id)"
              >
                采用服务器此项
              </v-btn>
              <v-btn
                size="small"
                variant="text"
                :disabled="keptDraftIds.has(change.id)"
                @click="keepDraftRow(change)"
              >
                {{ keptDraftIds.has(change.id) ? '已保留草稿此项' : change.candidate ? '沿用该学生记录并保留草稿内容' : '保留草稿此项' }}
              </v-btn>
            </template>
          </div>
          <v-btn
            :disabled="unreviewed"
            @click="reviewAgainstCurrent"
          >
            以当前名单重新预览
          </v-btn>
        </template>
      </v-alert>
      <template v-if="revision && !loading">
        <div class="d-flex ga-2 my-3">
          <v-btn
            :disabled="busy || needsCheck"
            @click="rows.push({name: '', studentNumber: ''})"
          >
            添加学生
          </v-btn>
          <v-btn
            :disabled="busy || needsCheck"
            @click="pasteOpen = !pasteOpen"
          >
            批量粘贴
          </v-btn>
          <span class="align-self-center">{{ rows.length }} / 120 人</span>
        </div>
        <div
          v-if="pasteOpen"
          class="mb-4"
        >
          <v-alert
            type="info"
            variant="tonal"
            class="mb-3"
          >
            从 Excel 复制“学号、姓名”两列，每行一人，姓名不能为空。同名学生请填写不同学号，或在下方表格中逐项添加。相同学号保留学生身份；更改学号或无学号学生改名，请直接编辑下方表格。
          </v-alert>
          <v-select
            v-model="importMode"
            :items="[{title: '追加 / 更新（保留其他学生）', value: 'append'}, {title: '整班替换（未列出的学生将移出）', value: 'replace'}]"
            label="导入方式"
            :disabled="busy || needsCheck"
          />
          <v-textarea
            v-model="pasteText"
            label="粘贴名单"
            :disabled="busy || needsCheck"
            rows="5"
          />
          <v-btn
            :disabled="busy || needsCheck"
            @click="applyImport"
          >
            预览导入
          </v-btn>
        </div>
        <v-row
          v-for="(student, index) in rows"
          :key="student.id || `new-${index}`"
          class="roster-row"
          align="center"
        >
          <v-col cols="4">
            <v-text-field
              v-model="student.studentNumber"
              :label="`学号 ${index + 1}`"
              :disabled="busy || needsCheck"
              maxlength="64"
              hide-details
            />
          </v-col>
          <v-col cols="4">
            <v-text-field
              v-model="student.name"
              :label="`姓名 ${index + 1}`"
              :disabled="busy || needsCheck"
              maxlength="64"
              hide-details
            />
          </v-col>
          <v-col
            cols="4"
            class="d-flex flex-wrap"
          >
            <v-btn
              icon="mdi-arrow-up"
              size="small"
              variant="text"
              :aria-label="`上移第 ${index + 1} 人`"
              :disabled="busy || needsCheck || index === 0"
              @click="move(index, -1)"
            />
            <v-btn
              icon="mdi-arrow-down"
              size="small"
              variant="text"
              :aria-label="`下移第 ${index + 1} 人`"
              :disabled="busy || needsCheck || index === rows.length - 1"
              @click="move(index, 1)"
            />
            <v-btn
              icon="mdi-account-minus-outline"
              size="small"
              variant="text"
              :aria-label="`移出第 ${index + 1} 人`"
              :disabled="busy || needsCheck"
              @click="rows.splice(index, 1)"
            />
          </v-col>
        </v-row>
        <v-alert
          v-if="!rows.length"
          type="info"
          variant="tonal"
        >
          当前名单为空，可添加学生或批量粘贴。
        </v-alert>
        <v-btn
          color="primary"
          class="mt-5"
          :disabled="!dirty || busy || needsCheck"
          @click="previewSave"
        >
          预览并保存
        </v-btn>
      </template>
    </v-card-text>
    <v-dialog
      v-model="previewOpen"
      max-width="720"
      :persistent="busy"
    >
      <v-card title="核对名单变更">
        <v-card-text style="max-height: 60vh; overflow-y: auto">
          <p
            v-for="(change, index) in changes"
            :key="index"
            class="mb-2"
          >
            {{ change }}
          </p>
          <p>移出的学生会停用，历史考勤与学生记录仍保留。</p>
        </v-card-text>
        <v-card-actions>
          <v-btn
            :disabled="busy"
            @click="previewOpen = false"
          >
            返回修改
          </v-btn>
          <v-btn
            color="primary"
            :loading="busy"
            @click="save"
          >
            确认保存名单
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-card>
</template>

<script setup>
import {computed, onUnmounted, ref, watch} from "vue";
import {classworksV2Api, describeApiError} from "@/utils/classworksV2Client";
import {confirmAction} from "@/utils/actionDialog";
import {editableRoster, importRoster, rosterChanges, validateRoster} from "@/utils/classRoster";

const props = defineProps({schoolId: {type: String, required: true}, termId: {type: String, required: true}});
const emit = defineEmits(["dirty"]);
const structure = ref({grades: [], administrativeClasses: []});
const gradeId = ref(""), classId = ref(""), rows = ref([]), baseline = ref([]), revision = ref(null);
const loading = ref(false), busy = ref(false), error = ref(""), message = ref("");
const pasteOpen = ref(false), pasteText = ref(""), importMode = ref("append"), previewOpen = ref(false);
const changes = ref([]), submitted = ref([]);
const needsCheck = ref(false), classStopped = ref(false), currentRoster = ref(null), keptDraftIds = ref(new Set());
let generation = 0;
const dirty = computed(() => JSON.stringify(editableRoster(rows.value)) !== JSON.stringify(baseline.value) || Boolean(pasteText.value.trim()));
watch(dirty, value => emit("dirty", value), {immediate: true});
const classes = computed(() => structure.value.administrativeClasses.filter(c => c.gradeId === gradeId.value && c.isActive !== false));
const scope = () => `${props.schoolId}:${props.termId}:${classId.value}`;
const discard = () => !dirty.value || confirmAction({title: "放弃未保存的名单？", message: "可先复制保留当前输入。重新载入或切换班级会丢弃未保存修改。", confirmText: "放弃并继续", color: "warning"});
function reset() {
  rows.value = []; baseline.value = []; revision.value = null;
  pasteText.value = ""; pasteOpen.value = false; previewOpen.value = false;
  changes.value = []; submitted.value = []; needsCheck.value = false; classStopped.value = false;
  currentRoster.value = null; keptDraftIds.value.clear();
}
function readSnapshot(result) {
  if (!result?.revision || typeof result.revision !== "string" || !Array.isArray(result.students)
    || result.students.some(s => !s?.id || typeof s.name !== "string")
    || new Set(result.students.map(s => s.id)).size !== result.students.length) {
    throw new Error("服务器返回的名单缺少完整学生记录或版本，请重新核对。");
  }
  return {revision: result.revision, students: editableRoster(result.students)};
}
function bindRoster(snapshot) {
  reset();
  baseline.value = snapshot.students; rows.value = editableRoster(snapshot.students); revision.value = snapshot.revision;
}
function failed(e, fallback) {
  if ([401, 403, 404].includes(e.response?.status)) reset();
  message.value = "";
  error.value = describeApiError(e, fallback);
}
async function loadStructure() {
  const request = ++generation;
  reset(); classId.value = ""; gradeId.value = ""; structure.value = {grades: [], administrativeClasses: []};
  busy.value = false; loading.value = true; error.value = ""; message.value = "";
  try {
    const result = await classworksV2Api.managedAcademicStructure(props.schoolId, props.termId);
    if (request !== generation) return;
    structure.value = result; gradeId.value = result.grades[0]?.id || "";
    classId.value = classes.value[0]?.id || "";
    await loadRoster();
  } catch (e) { if (request === generation) error.value = describeApiError(e, "加载班级失败"); }
  finally { if (request === generation) loading.value = false; }
}
async function loadRoster(preserveUntilLoaded = false) {
  const request = ++generation, initialScope = scope();
  if (!preserveUntilLoaded) reset();
  error.value = ""; message.value = ""; loading.value = true;
  try {
    if (!classId.value) return;
    const result = await classworksV2Api.managedClassRoster(props.schoolId, classId.value);
    if (request !== generation || initialScope !== scope()) return;
    bindRoster(readSnapshot(result));
  } catch (e) { if (request === generation) failed(e, "读取名单失败，请重试"); }
  finally { if (request === generation) loading.value = false; }
}
async function mayLeave() {
  const request = generation, target = scope();
  return !busy.value && !loading.value && await discard() && request === generation && target === scope();
}
async function chooseGrade(value) {
  if (value === gradeId.value || !await mayLeave()) return;
  gradeId.value = value; classId.value = classes.value[0]?.id || ""; await loadRoster();
}
async function chooseClass(value) {
  if (value === classId.value || !await mayLeave()) return;
  classId.value = value; await loadRoster();
}
async function reload() {
  if (classStopped.value) return checkCurrent();
  if (!await mayLeave()) return;
  if (classId.value) await loadRoster(true);
  else await loadStructure();
}
function move(index, delta) { const [row] = rows.value.splice(index, 1); rows.value.splice(index + delta, 0, row); }
function applyImport() {
  try { rows.value = importRoster(pasteText.value, rows.value, importMode.value); pasteText.value = ""; error.value = ""; previewSave(); }
  catch (e) { error.value = e.message; }
}
function previewSave() {
  if (needsCheck.value || busy.value || !revision.value) return;
  try {
    if (pasteText.value.trim()) throw new Error("请先预览导入，或清空尚未处理的粘贴内容");
    submitted.value = validateRoster(rows.value); changes.value = rosterChanges(baseline.value, submitted.value);
    if (!changes.value.length) throw new Error("名单没有变化");
    error.value = ""; previewOpen.value = true;
  } catch (e) { error.value = e.message; }
}
async function save() {
  if (busy.value || needsCheck.value || !previewOpen.value) return;
  const initialScope = scope(), request = generation;
  busy.value = true; error.value = "";
  try {
    const result = await classworksV2Api.saveManagedClassRoster(props.schoolId, classId.value, submitted.value, revision.value);
    if (request !== generation || initialScope !== scope()) return;
    bindRoster(readSnapshot(result));
    message.value = "名单已保存，在线大屏将同步更新。";
  } catch (e) {
    if (request !== generation || initialScope !== scope()) return;
    const status = e.response?.status;
    const code = e.response?.data?.code;
    classStopped.value = code === "CLASS_ROSTER_CLASS_INACTIVE";
    needsCheck.value = classStopped.value || code === "CLASS_ROSTER_CONFLICT" || !status || status === 408 || status >= 500;
    failed(e, "保存失败，输入已保留");
  } finally {
    if (request === generation) { busy.value = false; previewOpen.value = false; }
  }
}
function positions(students) {
  return new Map(students.map((student, index) => [student.id, {student, index}]).filter(([id]) => id));
}
function sameEntry(a, b) {
  return a?.index === b?.index && a?.student.name === b?.student.name && a?.student.studentNumber === b?.student.studentNumber;
}
function describeRow(row) {
  return row ? `第 ${row.index + 1} 行 · ${row.student.studentNumber || "无学号"} · ${row.student.name}` : "名单中无此记录";
}
const remoteChanges = computed(() => {
  if (!currentRoster.value) return [];
  const original = positions(baseline.value), server = positions(currentRoster.value.students), draft = positions(rows.value);
  const before = [...original.keys()].filter(id => server.has(id));
  const moved = new Set([...server.keys()].filter(id => original.has(id)).filter((id, index) => id !== before[index]));
  return [...new Set([...server.keys(), ...original.keys()])]
    .filter(id => {
      const old = original.get(id)?.student, now = server.get(id)?.student;
      return !old || !now || moved.has(id) || old.name !== now.name || old.studentNumber !== now.studentNumber;
    })
    .map(id => {
      const actual = server.get(id), local = draft.get(id);
      // Show a newly numbered row as a possible match. Only an explicit choice binds its ID.
      const index = !original.has(id) && !local && actual?.student.studentNumber
        ? rows.value.findIndex(s => !s.id && s.studentNumber.trim() === actual.student.studentNumber) : -1;
      const candidate = index >= 0 ? {index, student: rows.value[index]} : null;
      return {id, candidate, serverLabel: describeRow(actual),
        draftLabel: candidate ? `新增行（同学号）：${describeRow(candidate)}` : describeRow(local), matches: sameEntry(actual, local)};
    });
});
const unreviewed = computed(() => remoteChanges.value.some(item => !item.matches && !keptDraftIds.value.has(item.id)));

async function checkCurrent() {
  if (!needsCheck.value || busy.value || loading.value) return;
  const request = ++generation, target = scope();
  loading.value = true; error.value = ""; message.value = "";
  currentRoster.value = null; keptDraftIds.value.clear();
  try {
    if (classStopped.value) {
      const catalog = await classworksV2Api.managedAcademicStructure(props.schoolId, props.termId);
      if (request !== generation || target !== scope()) return;
      const room = catalog.administrativeClasses.find(item => item.id === classId.value);
      if (!room || room.isActive !== true) {
        error.value = "尚未查到原班恢复启用，草稿仍可查看。";
        return;
      }
      structure.value = catalog;
      gradeId.value = room.gradeId;
    }
    const result = await classworksV2Api.managedClassRoster(props.schoolId, classId.value);
    if (request !== generation || target !== scope()) return;
    const snapshot = readSnapshot(result);
    classStopped.value = false;
    const server = snapshot.students, wanted = rows.value;
    const oldIds = new Set(baseline.value.map(s => s.id));
    const matches = wanted.length === server.length && wanted.every((student, index) => {
      const actual = server[index];
      return (student.id ? student.id === actual.id : !oldIds.has(actual.id))
        && student.name.trim() === actual.name && student.studentNumber.trim() === actual.studentNumber;
    });
    if (matches) {
      bindRoster(snapshot);
      message.value = "服务器当前名单与提交内容一致，已载入服务器上的学生记录。";
    } else if (revision.value === result.revision) {
      needsCheck.value = false;
      message.value = "服务器仍是原版本，草稿已保留。请重新预览后确认。";
    } else {
      currentRoster.value = snapshot;
    }
  } catch (e) {
    if (request === generation && target === scope()) failed(e, "暂时无法核对服务器名单，请重试");
  } finally { if (request === generation) loading.value = false; }
}
function adoptServerRow(id) {
  if (!currentRoster.value) return;
  const server = currentRoster.value.students;
  const position = server.findIndex(item => item.id === id);
  const candidate = remoteChanges.value.find(item => item.id === id)?.candidate;
  const local = candidate?.index ?? rows.value.findIndex(item => item.id === id);
  if (local >= 0) rows.value.splice(local, 1);
  if (position >= 0) rows.value.splice(position, 0, {...server[position]});
  keptDraftIds.value.delete(id);
}
function keepDraftRow(change) {
  if (change.candidate) change.candidate.student.id = change.id;
  keptDraftIds.value.add(change.id);
}
function reviewAgainstCurrent() {
  if (!currentRoster.value || unreviewed.value) return;
  baseline.value = currentRoster.value.students; revision.value = currentRoster.value.revision;
  currentRoster.value = null; keptDraftIds.value.clear(); needsCheck.value = false;
  if (dirty.value) previewSave();
  else message.value = "草稿与服务器当前名单一致，无需保存。";
}
watch(() => [props.schoolId, props.termId], loadStructure, {immediate: true});
onUnmounted(() => { generation++; emit("dirty", false); });
</script>
