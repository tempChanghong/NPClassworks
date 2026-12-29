<template>
  <v-bottom-sheet
    :model-value="modelValue"
    inset
    max-height="88vh"
    scrollable
    @update:model-value="requestVisibility"
  >
    <v-card
      class="screen-composer rounded-t-xl"
      :inert="requestBusy || undefined"
      :aria-busy="requestBusy"
    >
      <v-card-title class="screen-composer__title d-flex align-center pa-5 pb-3">
        <v-icon
          class="mr-3"
          color="primary"
          icon="mdi-monitor-edit"
        />
        {{ publication ? "修改作业" : "快速录入作业" }}
        <v-spacer />
        <v-chip
          prepend-icon="mdi-history"
          size="small"
          variant="tonal"
        >
          自动保留历史版本
        </v-chip>
      </v-card-title>

      <v-card-text
        v-if="draftReadError"
        class="screen-composer__body px-5"
      >
        <v-alert
          class="mb-4"
          type="error"
          variant="tonal"
        >
          {{ draftReadError }}
        </v-alert>
        <v-btn
          variant="tonal"
          @click="restoreDraft"
        >
          重新读取草稿
        </v-btn>
      </v-card-text>
      <v-card-text
        v-else
        class="screen-composer__body px-5"
        :inert="!draftReady"
      >
        <v-alert
          v-if="draftReady && !draftScopeCurrent"
          class="mb-4"
          type="warning"
          variant="tonal"
        >
          大屏绑定已变化，原班级草稿已保留。请关闭录入窗口后重新打开，避免保存到其他班级。
        </v-alert>
        <v-alert
          v-if="draftSaveFailed"
          class="mb-4"
          type="warning"
          variant="tonal"
        >
          本机草稿未能保存，请保留录入窗口，联网提交或恢复存储后重试。远程重载已暂缓。
        </v-alert>
        <v-alert
          v-if="draftRestored"
          class="mb-4"
          color="info"
          icon="mdi-file-restore-outline"
          variant="tonal"
        >
          已自动恢复这台大屏上次未保存的内容。
          <template #append>
            <v-btn
              variant="text"
              @click="discardRecoveredDraft"
            >
              放弃草稿
            </v-btn>
          </template>
        </v-alert>

        <section class="composer-section">
          <div class="composer-section__label">
            选择科目
          </div>
          <div class="subject-choice-grid">
            <v-btn
              v-for="subject in eligibleSubjects"
              :key="subject.id"
              :color="form.subjectId === subject.id ? 'primary' : undefined"
              height="62"
              :variant="form.subjectId === subject.id ? 'flat' : 'tonal'"
              @click="form.subjectId = subject.id"
            >
              {{ subject.name }}
            </v-btn>
          </div>
        </section>

        <section
          v-if="form.subjectId"
          class="composer-section"
        >
          <div class="composer-section__label">
            发布到
          </div>
          <v-alert
            v-if="eligibleTargets.length === 1"
            color="success"
            icon="mdi-check-circle-outline"
            variant="tonal"
          >
            <strong>{{ eligibleTargets[0].name }}</strong>
            <span class="ml-2">{{ targetSubtitle(eligibleTargets[0]) }}，已自动选择</span>
          </v-alert>
          <div
            v-else-if="eligibleTargets.length > 1"
            class="target-choice-grid"
          >
            <v-btn
              v-for="workspace in eligibleTargets"
              :key="workspace.id"
              class="target-choice"
              :color="form.targetWorkspaceId === workspace.id ? 'primary' : undefined"
              height="72"
              :variant="form.targetWorkspaceId === workspace.id ? 'flat' : 'tonal'"
              @click="form.targetWorkspaceId = workspace.id"
            >
              <span class="target-choice__content">
                <strong>{{ workspace.name }}</strong>
                <small>{{ targetSubtitle(workspace) }}</small>
              </span>
            </v-btn>
          </div>
          <v-alert
            v-else
            type="warning"
            variant="tonal"
          >
            当前大屏没有配置该科目的可用教学班，请联系管理员检查授课结构。
          </v-alert>
        </section>

        <section class="composer-section">
          <div class="composer-section__label">
            输入作业
          </div>
          <v-textarea
            ref="contentInput"
            v-model="form.content"
            auto-grow
            class="screen-content-input"
            hide-details="auto"
            :label="form.optionalContent.trim() ? '必做内容' : '作业内容'"
            :placeholder="contentFocused ? '例如：完成练习册第 10～12 页' : ''"
            rows="4"
            variant="outlined"
            @blur="contentFocused = false"
            @focus="contentFocused = true"
          />
          <slot
            name="text-input"
            field="content"
            :target="textTargets.content"
          >
            <HandwritingTextInput
              field="content"
              :target="textTargets.content"
            />
          </slot>
          <HomeworkQuickInputBar
            density="screen"
            :items="quickInputs"
            :subject-id="form.subjectId"
            @insert="insertQuickInput"
          />
          <v-textarea
            ref="optionalInput"
            v-model="form.optionalContent"
            auto-grow
            class="mt-4"
            counter="6000"
            label="选做内容（可选）"
            rows="2"
            variant="outlined"
          />
          <slot
            name="text-input"
            field="optionalContent"
            :target="textTargets.optionalContent"
          >
            <HandwritingTextInput
              field="optionalContent"
              :target="textTargets.optionalContent"
            />
          </slot>
        </section>

        <section class="composer-section">
          <div class="composer-section__label">
            需带清单
          </div>
          <v-textarea
            v-model="form.materials"
            auto-grow
            counter="500"
            label="需带物品（可选）"
            rows="2"
            variant="outlined"
          />
          <v-text-field
            v-model="form.materialsDate"
            hint="填写需带物品时，请同时选择携带日期。"
            label="携带日期"
            persistent-hint
            type="date"
            variant="outlined"
          />
        </section>

        <section class="composer-section">
          <div class="composer-section__label">
            截止时间
          </div>
          <div class="d-flex align-center flex-wrap ga-2">
            <v-btn
              v-for="(preset, index) in quickDeadlines"
              :key="`${preset.label}-${preset.dateRule || 'relative'}-${preset.dayOffset ?? preset.weekday}-${preset.time}-${index}`"
              variant="tonal"
              @click="setQuickDeadline(preset)"
            >
              {{ preset.label }}
            </v-btn>
            <v-btn
              v-if="form.dueAt"
              prepend-icon="mdi-close"
              variant="text"
              @click="form.dueAt = ''"
            >
              清除
            </v-btn>
            <v-chip
              v-if="form.dueAt"
              color="primary"
              prepend-icon="mdi-calendar-clock"
              variant="tonal"
            >
              {{ dueAtLabel }}
            </v-chip>
          </div>
        </section>

        <v-expansion-panels
          v-model="advancedPanel"
          class="mb-4"
          variant="accordion"
        >
          <v-expansion-panel value="advanced">
            <v-expansion-panel-title>
              更多设置：标题、日期、自定义截止时间和优先级
            </v-expansion-panel-title>
            <v-expansion-panel-text>
              <v-row>
                <v-col
                  cols="12"
                  md="6"
                >
                  <v-text-field
                    v-model="form.title"
                    label="标题（可选）"
                    variant="outlined"
                  />
                </v-col>
                <v-col
                  cols="12"
                  md="6"
                >
                  <v-text-field
                    v-model="form.boardDate"
                    label="作业板日期"
                    type="date"
                    variant="outlined"
                  />
                </v-col>
                <v-col
                  cols="12"
                  md="6"
                >
                  <v-text-field
                    v-model="form.dueAt"
                    label="自定义截止时间"
                    type="datetime-local"
                    variant="outlined"
                  />
                </v-col>
                <v-col
                  cols="12"
                  md="6"
                >
                  <v-select
                    v-model="form.priority"
                    :items="priorities"
                    item-title="title"
                    item-value="value"
                    label="优先级"
                    variant="outlined"
                  />
                </v-col>
              </v-row>
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>

        <v-alert
          v-if="duplicateWarning"
          class="mb-4"
          color="warning"
          icon="mdi-content-duplicate"
          title="相同作业可能已经录入"
          variant="tonal"
        >
          <div>{{ duplicateWarning.message }}。本次输入尚未保存，请先核对。</div>
          <v-list
            class="duplicate-list mt-2 rounded-lg"
            density="compact"
            lines="two"
          >
            <v-list-item
              v-for="item in duplicateWarning.duplicates"
              :key="item.id"
              prepend-icon="mdi-book-check-outline"
              :subtitle="duplicateAssignmentDescription(item)"
              :title="item.title || item.content || '未命名作业'"
            />
          </v-list>
          <div class="d-flex flex-wrap ga-2 mt-3">
            <v-btn
              prepend-icon="mdi-pencil-outline"
              variant="text"
              @click="duplicateWarning = null"
            >
              返回修改
            </v-btn>
            <v-btn
              :loading="saving"
              prepend-icon="mdi-content-save-check-outline"
              variant="flat"
              @click="save(true)"
            >
              确认仍然保存
            </v-btn>
          </div>
        </v-alert>

        <v-alert
          v-if="conflict"
          class="mb-4"
          color="warning"
          icon="mdi-source-branch-sync"
          title="其他设备已经修改了这项作业"
          variant="tonal"
        >
          <div>{{ conflictMessage }}</div>
          <div
            v-if="screenConflictRows.length"
            class="screen-conflict-comparison mt-3"
          >
            <div
              v-for="row in screenConflictRows"
              :key="row.key"
              class="screen-conflict-comparison__row"
            >
              <strong>{{ row.label }}</strong>
              <span>服务器：{{ row.currentValue }}</span>
              <span>本机：{{ row.localValue }}</span>
            </div>
          </div>
          <div class="d-flex flex-wrap ga-2 mt-3">
            <v-btn
              :loading="conflictReloading"
              prepend-icon="mdi-cloud-download-outline"
              variant="flat"
              @click="reloadLatest"
            >
              放弃本机输入并载入最新版
            </v-btn>
            <v-btn
              v-if="conflict.latestPublication"
              :loading="conflictApplying"
              prepend-icon="mdi-source-merge"
              variant="tonal"
              @click="applyLocalOnLatest"
            >
              以本机输入生成新版本
            </v-btn>
            <v-btn
              :loading="conflictCopying"
              prepend-icon="mdi-content-copy"
              variant="tonal"
              @click="saveConflictCopy"
            >
              另存为一项新作业
            </v-btn>
          </div>
        </v-alert>

        <v-alert
          v-if="localError || store.screenError"
          class="mb-4"
          type="error"
          variant="tonal"
        >
          {{ localError || store.screenError }}
        </v-alert>
      </v-card-text>

      <v-card-actions class="screen-composer__actions px-5 py-4">
        <v-btn
          v-if="screenTrashCandidate(basePublication, store.screenSession)"
          :disabled="requestBusy || !draftReady || !draftScopeCurrent || draftSaveFailed || !!draftReadError || !!conflict || store.feedUsingCache"
          color="error"
          size="large"
          @click="$emit('trash', basePublication)"
        >
          删除作业
        </v-btn>
        <div
          v-else
          class="text-body-2 text-medium-emphasis"
        >
          大屏保存后会同步到作业板
        </div>
        <v-spacer />
        <v-btn
          size="large"
          @click="requestVisibility(false)"
        >
          取消
        </v-btn>
        <v-btn
          color="primary"
          :disabled="!canSave || Boolean(conflict || duplicateWarning)"
          :loading="saving"
          min-width="180"
          prepend-icon="mdi-content-save-outline"
          size="x-large"
          @click="save(false)"
        >
          保存作业
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-bottom-sheet>
</template>

<script setup>
import {optionalHomeworkOf, withOptionalHomework} from "@/utils/homeworkInstructions";
import {preparationOf, withPreparation} from "@/utils/homeworkPreparation";
import {isNoHomework} from "@/utils/noHomework";
import {computed, nextTick, onUnmounted, reactive, ref, watch} from "vue";
import {registerScreenReloadBlocker} from "@/utils/screenReloadProtection";
import {openScreenDraftStorage} from "@/utils/screenDraftSession";
import {screenTrashCandidate} from "@/utils/homeworkTrash";
import {useClassworksV2Store} from "@/stores/classworksV2";
import {describeApiError, getClassroomScreenToken} from "@/utils/classworksV2Client";
import HandwritingTextInput from "@/features/handwriting/HandwritingTextInput.vue";
import {createTextInputTarget} from "@/utils/textInputTarget";
import HomeworkQuickInputBar from "@/components/v2/HomeworkQuickInputBar.vue";
import {todayBoardDate} from "@/utils/boardDate";
import {
  resolveHomeworkQuickDeadline,
  sanitizeHomeworkQuickDeadlines,
} from "@/utils/homeworkQuickDeadlines";
import {insertHomeworkQuickInput, sanitizeHomeworkQuickInputs} from "@/utils/homeworkQuickInputs";
import {
  clearScreenHomeworkDraft,
  loadScreenHomeworkDraft,
  saveScreenHomeworkDraft,
  hasMeaningfulScreenHomeworkDraft,
} from "@/utils/screenHomeworkDraft";
import {
  publicationConflictMessage,
  publicationConflictState,
} from "@/utils/publicationConflict";
import {buildConflictComparison, PUBLICATION_CONFLICT_FIELDS} from "@/utils/conflictComparison";
import {
  duplicateAssignmentDescription,
  publicationDuplicateState,
} from "@/utils/publicationDuplicate";
import {confirmAction} from "@/utils/actionDialog";

const props = defineProps({
  modelValue: Boolean,
  publication: {
    type: Object,
    default: null,
  },
});
const emit = defineEmits(["update:modelValue", "saved", "trash"]);
const store = useClassworksV2Store();
const saving = ref(false);
const localError = ref("");
const basePublication = ref(props.publication);
const conflict = ref(null);
const conflictReloading = ref(false);
const conflictCopying = ref(false);
const conflictApplying = ref(false);
const requestBusy = computed(() => saving.value || conflictApplying.value || conflictCopying.value || conflictReloading.value);
const duplicateWarning = ref(null);
const contentFocused = ref(false);
const contentInput = ref(null);
const optionalInput = ref(null);
const advancedPanel = ref();
const draftRestored = ref(false);
const draftReady = ref(false);
const draftSaveFailed = ref(false);
const draftReadError = ref("");
const draftBindingScope = ref("");
const credentialEpoch = ref(0);
const bindingIdentity = () => JSON.stringify([store.screenSession?.binding?.id,
  store.screenSession?.binding?.credentialVersion, getClassroomScreenToken(), credentialEpoch.value]);
const bindingScope = computed(bindingIdentity);
const draftScopeCurrent = computed(() => bindingScope.value === draftBindingScope.value);
function credentialChanged(event) {
  if (event.key === null || event.key === "classworks-v2-screen-token") credentialEpoch.value++;
}
window.addEventListener("storage", credentialChanged);
onUnmounted(() => window.removeEventListener("storage", credentialChanged));
let draftStorage;
let draftLoadVersion = 0;
onUnmounted(() => { draftLoadVersion += 1; draftReady.value = false; });
const releaseReloadBlocker = registerScreenReloadBlocker(store, () =>
  props.modelValue || saving.value || conflictApplying.value || conflictCopying.value || conflictReloading.value);
onUnmounted(releaseReloadBlocker);
const form = reactive({
  subjectId: "",
  targetWorkspaceId: "",
  title: "",
  content: "",
  optionalContent: "",
  materials: "",
  materialsDate: "",
  boardDate: todayBoardDate(),
  dueAt: "",
  priority: "NORMAL",
});

const textTargets = Object.fromEntries(["content", "optionalContent"].map(field => [field, createTextInputTarget({
  limit: field === "optionalContent" ? 6000 : Infinity,
  read: () => form[field], write: value => { form[field] = value; },
  label: () => `${eligibleSubjects.value.find(s => s.id === form.subjectId)?.name || "未选择科目"} · ${eligibleTargets.value.find(w => w.id === form.targetWorkspaceId)?.name || "未选择班级"} · ${form.boardDate}`,
  textarea: () => (field === "content" ? contentInput : optionalInput).value?.$el?.querySelector("textarea"),
  disabled: () => !props.modelValue || !draftReady.value || !draftScopeCurrent.value || Boolean(draftReadError.value || requestBusy.value || conflict.value),
  context: () => ["screen", field, props.modelValue, bindingIdentity(),
    basePublication.value?.id, basePublication.value?.revision,
    form.subjectId, form.targetWorkspaceId, form.boardDate],
})]));

const priorities = [
  {title: "普通", value: "NORMAL"},
  {title: "重要", value: "IMPORTANT"},
  {title: "紧急", value: "URGENT"},
];
const eligibleSubjects = computed(() => (store.screenSession?.subjects || []).filter(
  (subject) => store.eligibleScreenWorkspaces(subject.id).length > 0,
));
const eligibleTargets = computed(() => store.eligibleScreenWorkspaces(form.subjectId));
const quickDeadlines = computed(() => sanitizeHomeworkQuickDeadlines(
  store.screenSession?.homeworkSettings?.quickDeadlines,
));
const quickInputs = computed(() => sanitizeHomeworkQuickInputs(
  store.screenSession?.homeworkSettings?.quickInputs,
));
const canSave = computed(() => Boolean(
  draftReady.value &&
  draftScopeCurrent.value &&
  !draftReadError.value && !conflict.value &&
  form.subjectId &&
  form.targetWorkspaceId &&
  (form.title.trim() || form.content.trim()),
));
const conflictMessage = computed(() => publicationConflictMessage(conflict.value));
const validDeadline = computed(() => !form.dueAt || Number.isFinite(Date.parse(form.dueAt)));
const screenWriteInput = computed(() => ({
  subjectId: form.subjectId,
  targetWorkspaceIds: [form.targetWorkspaceId],
  title: form.title,
  content: form.content,
  boardDate: form.boardDate,
  dueAt: form.dueAt && validDeadline.value ? new Date(form.dueAt).toISOString() : null,
  priority: form.priority,
  publishAt: basePublication.value?.publishAt,
  status: "PUBLISHED",
}));
// Comparison remains available while the preparation date is incomplete.
const screenConflictInput = computed(() => ({
  ...screenWriteInput.value,
  contentJson: {
    ...basePublication.value?.contentJson,
    optionalContent: form.optionalContent.trim(),
    preparation: form.materials.trim() ? {text: form.materials.trim(), date: form.materialsDate} : null,
  },
}));
const screenConflictRows = computed(() => buildConflictComparison(
  screenConflictInput.value,
  conflict.value?.latestPublication,
  PUBLICATION_CONFLICT_FIELDS,
));
const dueAtLabel = computed(() => form.dueAt
  ? !validDeadline.value ? "截止时间无效，请清除后重新填写" : new Intl.DateTimeFormat("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(form.dueAt))
  : "");

watch(() => props.publication, (publication) => {
  if (props.modelValue && draftReady.value) return;
  basePublication.value = publication;
  conflict.value = null;
  duplicateWarning.value = null;
  loadPublication(publication);
}, {immediate: true});
watch(() => props.modelValue, (open) => {
  if (open) restoreDraft();
  else { draftReady.value = false; draftLoadVersion += 1; }
}, {immediate: true});
watch(() => form.subjectId, () => {
  if (!eligibleTargets.value.some((workspace) => workspace.id === form.targetWorkspaceId)) {
    form.targetWorkspaceId = eligibleTargets.value.length === 1 ? eligibleTargets.value[0].id : "";
  }
});
watch(form, () => {
  duplicateWarning.value = null;
  if (!props.modelValue || !draftReady.value || !draftScopeCurrent.value) return;
  const saved = saveScreenHomeworkDraft(
    store.screenSession?.binding?.id,
    basePublication.value?.id || "new",
    draftSnapshot(),
    draftStorage,
  );
  draftSaveFailed.value = hasMeaningfulScreenHomeworkDraft(form) && !saved;
}, {deep: true});

function localDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function draftSnapshot() {
  return {...form, baseRevision: basePublication.value?.revision ?? null,
    basePublishAt: basePublication.value?.publishAt ?? null};
}

function writeInput(publication = basePublication.value) {
  if (bindingIdentity() !== draftBindingScope.value) throw new Error("大屏绑定或凭证已变化，当前输入未清除，请关闭后重新打开录入。");
  // All save paths, including offline conflict copies, share validation.
  if (!form.subjectId || !form.targetWorkspaceId) throw new Error("请选择科目和具体班级");
  if (!form.title.trim() && !form.content.trim()) throw new Error("标题和作业内容不能同时为空");
  if (!validDeadline.value) throw new Error("截止时间无效，请清除后重新填写。当前输入已保留。");
  // On conflict, preserve the latest noneditable teacher metadata.
  const metadata = {...publication?.contentJson};
  delete metadata.correctionReason;
  if (metadata.kind === "NO_HOMEWORK") {
    if (!isNoHomework({type: "ASSIGNMENT", ...screenWriteInput.value, contentJson: metadata})) {
      delete metadata.kind;
      delete metadata.version;
    } else if (form.optionalContent.trim()) {
      throw new Error("请先将“今日无作业”改为实际作业内容，再填写选做内容。");
    }
  }
  return {
    ...screenWriteInput.value,
    contentJson: withPreparation(withOptionalHomework(metadata, form.optionalContent), form.materials, form.materialsDate),
    publishAt: publication?.publishAt || new Date().toISOString(),
  };
}

function requestVisibility(open) {
  if (!open && requestBusy.value) return;
  if (!open && draftSaveFailed.value) {
    // Recheck storage before closing; the latest keystroke may not have reached its watcher yet.
    const saved = saveScreenHomeworkDraft(store.screenSession?.binding?.id, basePublication.value?.id || "new", draftSnapshot(), draftStorage);
    draftSaveFailed.value = hasMeaningfulScreenHomeworkDraft(form) && !saved;
    if (draftSaveFailed.value) return;
  }
  emit("update:modelValue", open);
}

async function insertQuickInput(item) {
  const textarea = contentInput.value?.$el?.querySelector("textarea");
  const result = insertHomeworkQuickInput(form.content, textarea?.selectionStart, textarea?.selectionEnd, item);
  form.content = result.value;
  await nextTick();
  const nextTextarea = contentInput.value?.$el?.querySelector("textarea");
  nextTextarea?.focus();
  nextTextarea?.setSelectionRange(result.cursor, result.cursor);
}

function loadPublication(publication) {
  localError.value = "";
  advancedPanel.value = publication ? "advanced" : undefined;
  form.subjectId = publication?.subjectId || "";
  form.targetWorkspaceId = store.screenEditableWorkspaceId(publication)
    || publication?.targets?.[0]?.workspaceId
    || "";
  form.title = publication?.title || "";
  form.content = publication?.content || "";
  form.optionalContent = optionalHomeworkOf(publication);
  const preparation = preparationOf(publication);
  form.materials = preparation?.text || "";
  form.materialsDate = preparation?.date || "";
  form.boardDate = publication?.boardDate
    ? String(publication.boardDate).slice(0, 10)
    : store.boardDate;
  form.dueAt = localDateTime(publication?.dueAt);
  form.priority = publication?.priority || "NORMAL";
}

async function restoreDraft() {
  const version = ++draftLoadVersion;
  draftReady.value = false;
  const scope = draftBindingScope.value = bindingIdentity();
  basePublication.value = props.publication;
  conflict.value = null;
  draftRestored.value = false;
  draftSaveFailed.value = false;
  let draft;
  const bindingId = store.screenSession?.binding?.id;
  const publicationId = basePublication.value?.id || "new";
  try {
    const storage = await openScreenDraftStorage(bindingId, publicationId);
    if (version !== draftLoadVersion || !props.modelValue || scope !== bindingIdentity()) return;
    if (bindingId !== store.screenSession?.binding?.id || publicationId !== (basePublication.value?.id || "new")) return;
    draftStorage = storage;
    draft = loadScreenHomeworkDraft(
      store.screenSession?.binding?.id,
      basePublication.value?.id || "new",
      draftStorage,
    );
  } catch (error) {
    if (version !== draftLoadVersion || !props.modelValue || scope !== bindingIdentity()) return;
    draftReadError.value = `无法读取本机草稿，原数据已保留。请恢复本机存储后重试。${error.message || ""}`;
    return;
  }
  draftReadError.value = "";
  loadPublication(basePublication.value);
  if (draft) {
    for (const key of Object.keys(form)) if (key in draft) form[key] = draft[key];
    const latest = basePublication.value;
    if (latest) {
      basePublication.value = {...latest, revision: draft.baseRevision,
        publishAt: draft.basePublishAt ?? latest.publishAt};
      if (draft.baseRevision !== latest.revision) {
        conflict.value = {expectedRevision: draft.baseRevision, latestRevision: latest.revision,
          latestPublication: latest, latestCertified: latest.isCertified, sourceRevisionUnknown: draft.baseRevision === null};
      }
    }
    draftRestored.value = true;
  }
  nextTick(() => {
    draftReady.value = version === draftLoadVersion && props.modelValue && scope === bindingIdentity() && !draftReadError.value;
  });
}

function discardRecoveredDraft() {
  if (draftReadError.value) return;
  clearScreenHomeworkDraft(
    store.screenSession?.binding?.id,
    basePublication.value?.id || "new",
    draftStorage,
  );
  draftReady.value = false;
  draftRestored.value = false;
  basePublication.value = props.publication;
  conflict.value = null;
  loadPublication(basePublication.value);
  nextTick(() => {
    draftReady.value = true;
  });
}

function targetSubtitle(workspace) {
  if (workspace.type === "ADMIN_CLASS") return "本行政班 · 随班科目";
  const sources = workspace.sourceClasses
    ?.map((item) => item.administrativeClass?.name)
    .filter(Boolean)
    .join("、");
  return sources ? `走班教学班 · 涉及 ${sources}` : "相关走班教学班";
}

function setQuickDeadline(preset) {
  form.dueAt = localDateTime(resolveHomeworkQuickDeadline(preset));
}

function draftRequestGuard() {
  const version = draftLoadVersion, storage = draftStorage, scope = bindingIdentity();
  return () => {
    // A reopened composer can share this document's draft key. An old component
    // must not clear that newer draft, emit completion, or apply a late read.
    if (!props.modelValue || version !== draftLoadVersion || storage !== draftStorage) return false;
    if (scope !== bindingIdentity()) {
      localError.value = "大屏绑定或凭证已变化，当前输入已保留，请关闭后重新打开录入。";
      return false;
    }
    return true;
  };
}

async function save(allowDuplicate = false) {
  if (requestBusy.value || !draftReady.value || draftReadError.value || conflict.value) return;
  localError.value = "";
  if (!form.subjectId || !form.targetWorkspaceId) {
    localError.value = "请选择科目和具体班级";
    return;
  }
  if (!form.title.trim() && !form.content.trim()) {
    localError.value = "标题和作业内容不能同时为空";
    return;
  }
  const isCurrent = draftRequestGuard();
  saving.value = true;
  try {
    const savedContext = {
      subjectName: eligibleSubjects.value.find((subject) => subject.id === form.subjectId)?.name || "作业",
      targetName: eligibleTargets.value.find((workspace) => workspace.id === form.targetWorkspaceId)?.name || "目标班级",
      operation: basePublication.value ? "updated" : "created",
    };
    const saved = await store.saveScreenPublication({
      ...writeInput(),
      ...(allowDuplicate ? {allowDuplicate: true} : {}),
    }, basePublication.value, savedContext);
    if (!isCurrent()) return;
    clearScreenHomeworkDraft(
      store.screenSession?.binding?.id,
      basePublication.value?.id || "new",
      draftStorage,
    );
    draftReady.value = false;
    draftRestored.value = false;
    emit("saved", saved, savedContext);
    emit("update:modelValue", false);
  } catch (error) {
    if (!isCurrent()) return;
    const duplicate = publicationDuplicateState(error);
    if (duplicate) {
      duplicateWarning.value = duplicate;
      conflict.value = null;
      localError.value = "";
      store.screenError = "";
      return;
    }
    const nextConflict = publicationConflictState(error, basePublication.value?.revision);
    if (nextConflict) {
      localError.value = "";
      store.screenError = "";
      try {
        const latestPublication = await store.latestPublication(basePublication.value.id, "screen");
        if (!isCurrent()) return;
        conflict.value = {...nextConflict, latestPublication};
      } catch {
        if (!isCurrent()) return;
        conflict.value = nextConflict;
      }
    } else {
      localError.value = describeApiError(error, "保存失败，当前输入已保留，请重试。");
    }
  } finally {
    saving.value = false;
  }
}

async function applyLocalOnLatest() {
  const latest = conflict.value?.latestPublication;
  if (requestBusy.value || !latest) return;
  const isCurrent = draftRequestGuard();
  if (!await confirmAction({
    title: "用本机输入生成新版本",
    message: "服务器当前版本会保留在历史中，本机输入（含选做内容、需带物品及携带日期）将成为下一个版本。提交说明等本页不可编辑的信息保留服务器最新版。",
    confirmText: "保存新版本",
    color: "warning",
  })) return;
  if (!isCurrent()) return;
  conflictApplying.value = true;
  localError.value = "";
  try {
    const context = {
      subjectName: eligibleSubjects.value.find((subject) => subject.id === form.subjectId)?.name || "作业",
      targetName: eligibleTargets.value.find((workspace) => workspace.id === form.targetWorkspaceId)?.name || "目标班级",
      operation: "updated",
    };
    const saved = await store.saveScreenPublication(writeInput(latest), latest, context);
    if (!isCurrent()) return;
    clearScreenHomeworkDraft(store.screenSession?.binding?.id, basePublication.value?.id || "new", draftStorage);
    conflict.value = null;
    emit("saved", saved, context);
    emit("update:modelValue", false);
  } catch (error) {
    if (!isCurrent()) return;
    const nextConflict = publicationConflictState(error, latest.revision);
    if (nextConflict) {
      // Discard the obsolete comparison before fetching; a failed read must not
      // leave a stale merge action available or escape this event handler.
      conflict.value = nextConflict;
      try {
        const latestPublication = await store.latestPublication(basePublication.value.id, "screen");
        if (!isCurrent()) return;
        conflict.value = {...nextConflict, latestPublication};
        localError.value = "保存期间内容再次变化，已更新对比，请重新确认。";
      } catch (failure) {
        if (!isCurrent()) return;
        const message = failure.response?.data?.message || failure.message || "载入最新版失败";
        localError.value = `保存期间内容再次变化，${message}。本机输入已保留，请重试载入最新版，或另存为一项新作业。`;
      }
    } else {
      localError.value = describeApiError(error, "保存失败，当前输入已保留，请重试。");
    }
  } finally {
    conflictApplying.value = false;
  }
}

async function reloadLatest() {
  if (requestBusy.value || !basePublication.value || !conflict.value) return;
  const isCurrent = draftRequestGuard();
  if (!await confirmAction({
    title: "载入服务器最新版",
    message: "当前输入会被替换。需要保留时，可以先将其另存为一项新作业。",
    confirmText: "载入最新版",
    color: "warning",
  })) return;
  if (!isCurrent()) return;
  conflictReloading.value = true;
  localError.value = "";
  try {
    const latest = await store.latestPublication(basePublication.value.id, "screen");
    if (!isCurrent()) return;
    basePublication.value = latest;
    conflict.value = null;
    loadPublication(latest);
  } catch (error) {
    if (!isCurrent()) return;
    localError.value = error.response?.data?.message || error.message || "载入最新版失败";
  } finally {
    conflictReloading.value = false;
  }
}

async function saveConflictCopy() {
  if (requestBusy.value || !conflict.value) return;
  const isCurrent = draftRequestGuard();
  conflictCopying.value = true;
  localError.value = "";
  try {
    const savedContext = {
      subjectName: eligibleSubjects.value.find((subject) => subject.id === form.subjectId)?.name || "作业",
      targetName: eligibleTargets.value.find((workspace) => workspace.id === form.targetWorkspaceId)?.name || "目标班级",
      operation: "created",
    };
    const saved = await store.saveScreenPublication({
      ...writeInput(),
      publishAt: new Date().toISOString(),
      allowDuplicate: true,
    }, null, savedContext);
    if (!isCurrent()) return;
    clearScreenHomeworkDraft(store.screenSession?.binding?.id, basePublication.value?.id || "new", draftStorage);
    conflict.value = null;
    emit("saved", saved, savedContext);
    emit("update:modelValue", false);
  } catch (error) {
    if (!isCurrent()) return;
    localError.value = describeApiError(error, "保存失败，当前输入已保留，请重试。");
  } finally {
    conflictCopying.value = false;
  }
}
</script>

<style scoped>
.screen-composer {
  margin: 0 auto;
  max-width: 1120px;
  width: min(1120px, 100%);
}

.screen-composer__title,
.screen-composer__actions {
  background: rgb(var(--v-theme-surface));
  position: sticky;
  z-index: 2;
}

.screen-composer__title { top: 0; }
.screen-composer__actions {
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  bottom: 0;
}

.screen-composer__body {
  padding-bottom: 20px;
}

.composer-section {
  margin-bottom: 20px;
}

.composer-section__label {
  font-size: 1rem;
  font-weight: 700;
  margin-bottom: 10px;
}

.subject-choice-grid,
.target-choice-grid {
  display: grid;
  gap: 10px;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
}

.target-choice-grid {
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
}

.target-choice__content {
  align-items: flex-start;
  display: flex;
  flex-direction: column;
  line-height: 1.25;
  text-align: left;
  width: 100%;
}

.target-choice__content small {
  font-size: 0.75rem;
  margin-top: 5px;
  opacity: 0.8;
}

.screen-content-input :deep(textarea) {
  font-size: 1.15rem;
  line-height: 1.6;
}

.screen-conflict-comparison {
  overflow: hidden;
  border: 1px solid rgba(var(--v-theme-warning), 0.35);
  border-radius: 12px;
}

.screen-conflict-comparison__row {
  display: grid;
  gap: 8px;
  grid-template-columns: minmax(100px, 0.5fr) minmax(0, 1fr) minmax(0, 1fr);
  padding: 10px 12px;
}

.screen-conflict-comparison__row + .screen-conflict-comparison__row {
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.screen-conflict-comparison__row span { overflow-wrap: anywhere; white-space: pre-wrap; }

@media (max-width: 700px) {
  .screen-composer__actions > div:first-child { display: none; }
  .subject-choice-grid { grid-template-columns: repeat(3, 1fr); }
  .screen-conflict-comparison__row { grid-template-columns: 1fr; }
}
</style>
