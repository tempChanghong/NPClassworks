<template>
  <v-card
    :inert="Boolean(reuseDraft && requestBusy)"
    class="publication-composer rounded-xl"
    variant="flat"
  >
    <v-card-title class="d-flex align-center pa-5">
      <v-icon
        class="mr-3"
        color="primary"
        icon="mdi-pencil-box-multiple-outline"
      />
      {{ isEditing ? "编辑发布" : reuseDraft ? "核对复用作业" : "新建发布" }}
    </v-card-title>
    <v-card-text class="px-5">
      <template v-if="reuseDraft">
        <v-alert
          class="mb-3"
          type="info"
          variant="tonal"
        >
          已带入历史内容。请重新选择发布班级，并核对新日期；旧截止时间与携带日期已清空。
        </v-alert>
      </template>
      <v-alert
        v-if="isEditing && confirmAfterSave"
        class="mb-5"
        color="success"
        icon="mdi-file-check-outline"
        variant="tonal"
      >
        保存修改后，系统将立即确认刚保存的新版本。
      </v-alert>
      <v-btn-toggle
        v-model="form.type"
        :disabled="isEditing || requestBusy || Boolean(reuseDraft)"
        class="mb-5"
        color="primary"
        mandatory
        variant="outlined"
      >
        <v-btn
          value="ASSIGNMENT"
          prepend-icon="mdi-book-open-page-variant"
        >
          作业
        </v-btn>
        <v-btn
          value="NOTICE"
          prepend-icon="mdi-bullhorn-outline"
        >
          通知
        </v-btn>
      </v-btn-toggle>
      <div
        v-if="isEditing"
        class="text-caption text-medium-emphasis mb-4"
      >
        发布类型创建后不能修改；需要其他类型时请新建发布。
      </div>
      <v-alert
        v-if="nativeNoticeLimit"
        class="mb-4"
        type="warning"
        variant="tonal"
      >
        <template v-if="editingBase.status === 'DRAFT'">
          这份草稿超过 NPEduTools 大屏的长度上限。
        </template>
        <template v-else>
          当前版本未投递到 NPEduTools 大屏，原文仍保存在发布记录中。
        </template>
        缩短标题或正文后再保存发布。
        <template v-if="nativeNoticeLimit.titleLimit && nativeNoticeLimit.contentLimit">
          标题最多 {{ nativeNoticeLimit.titleLimit }}、正文最多 {{ nativeNoticeLimit.contentLimit }} 个字符单位。
        </template>
      </v-alert>

      <v-select
        v-if="form.type === 'ASSIGNMENT'"
        v-model="form.subjectId"
        :items="store.teacherSubjects"
        item-title="name"
        item-value="id"
        label="科目"
        variant="outlined"
      />

      <v-autocomplete
        v-model="form.targetWorkspaceIds"
        :disabled="form.type === 'ASSIGNMENT' && !form.subjectId"
        :items="eligibleTargets"
        chips
        closable-chips
        item-title="name"
        item-value="id"
        label="发布到"
        multiple
        variant="outlined"
      >
        <template #item="{props: itemProps, item}">
          <v-list-item
            v-bind="itemProps"
            :subtitle="targetSubtitle(item.raw)"
            :title="item.raw.name"
          />
        </template>
        <template #chip="{props: chipProps, item}">
          <v-chip v-bind="chipProps">
            {{ item.raw.name }}
          </v-chip>
        </template>
      </v-autocomplete>

      <v-text-field
        v-if="form.type === 'ASSIGNMENT'"
        v-model="form.boardDate"
        hint="作业板显示日期；与定时发布时间独立"
        label="作业板日期"
        persistent-hint
        type="date"
        variant="outlined"
      />

      <v-textarea
        ref="contentInput"
        v-model="form.content"
        :disabled="form.noHomework"
        auto-grow
        :label="form.type === 'ASSIGNMENT' && (optionalExpanded || form.optionalContent) ? '必做内容' : '正文'"
        placeholder="使用换行分条填写"
        rows="5"
        variant="outlined"
      />
      <slot
        v-if="form.type === 'ASSIGNMENT' && !form.noHomework"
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
        v-if="form.type === 'ASSIGNMENT' && !form.noHomework"
        density="teacher"
        :items="quickInputs"
        :subject-id="form.subjectId"
        @insert="insertQuickInput"
      />
      <v-text-field
        v-model="form.title"
        :disabled="form.noHomework"
        label="标题（可选）"
        variant="outlined"
      />
      <v-switch
        v-if="form.type === 'ASSIGNMENT'"
        color="primary"
        label="该科目在所选日期无作业"
        :model-value="form.noHomework"
        @update:model-value="setNoHomework"
      />
      <v-btn
        v-if="form.type === 'ASSIGNMENT' && !form.noHomework && !optionalExpanded && !form.optionalContent"
        variant="text"
        @click="optionalExpanded = true"
      >
        添加选做内容
      </v-btn>
      <v-textarea
        v-if="form.type === 'ASSIGNMENT' && !form.noHomework && (optionalExpanded || form.optionalContent)"
        ref="optionalInput"
        v-model="form.optionalContent"
        label="选做内容（可选）"
        maxlength="6000"
        counter
        auto-grow
        rows="3"
        variant="outlined"
      />
      <slot
        v-if="form.type === 'ASSIGNMENT' && !form.noHomework && (optionalExpanded || form.optionalContent)"
        name="text-input"
        field="optionalContent"
        :target="textTargets.optionalContent"
      >
        <HandwritingTextInput
          field="optionalContent"
          :target="textTargets.optionalContent"
        />
      </slot>
      <v-btn
        v-if="form.type === 'ASSIGNMENT'"
        :disabled="templatesDisabled"
        class="mb-3"
        prepend-icon="mdi-file-document-multiple-outline"
        @click="templatesOpen = true"
      >
        个人作业模板
      </v-btn>
      <v-row
        v-if="form.type === 'ASSIGNMENT'"
        class="preparation-editor"
      >
        <v-col
          cols="12"
          md="8"
        >
          <v-textarea
            v-model="form.materials"
            label="需带物品（可选）"
            placeholder="例如：圆规、实验材料、运动服"
            rows="2"
            auto-grow
            maxlength="500"
            counter="500"
          />
        </v-col>
        <v-col
          cols="12"
          md="4"
        >
          <v-text-field
            v-model="form.materialsDate"
            type="date"
            label="携带日期"
            :disabled="!form.materials.trim()"
            hint="携带当天结束后退出当前清单"
            persistent-hint
          />
        </v-col>
      </v-row>
      <v-textarea
        v-if="form.type === 'ASSIGNMENT' && !form.noHomework"
        v-model="form.submission"
        label="提交说明（可选）"
        placeholder="例如：早读前交给数学课代表，订正在原卷上"
        maxlength="500"
        counter="500"
        rows="2"
        auto-grow
      />
      <v-textarea
        v-if="correctionEligible"
        v-model="form.correctionReason"
        label="本次更正原因（可选）"
        hint="只记录本次修改，不会沿用到下一次编辑"
        persistent-hint
        maxlength="300"
        counter="300"
        rows="2"
        auto-grow
      />
      <PublicationScreenPreview
        v-if="screenPreview"
        :publication="screenPreview.publication"
        :targets="screenPreview.targets"
        :timing="screenPreview.timing"
        @close="screenPreview = null"
      />
      <TeacherHomeworkTemplates
        v-if="templatesOpen"
        :title="form.title"
        :content="form.content"
        :materials="form.materials"
        :submission="form.submission"
        :optional-content="form.optionalContent"
        :applying="templateApplying"
        @close="templatesOpen = false"
        @apply="applyTemplate"
      />
      <details class="composer-target-tools mb-4">
        <summary>常用目标与选择说明</summary>
        <div
          v-if="targetShortcuts.length"
          class="d-flex flex-wrap ga-2 pt-3"
        >
          <v-chip
            v-for="shortcut in targetShortcuts"
            :key="shortcut.id"
            :prepend-icon="shortcut.favorite ? 'mdi-star' : 'mdi-history'"
            :color="shortcut.favorite ? 'warning' : undefined"
            variant="tonal"
            @click="applyTargetShortcut(shortcut)"
          >
            {{ shortcut.label }}
          </v-chip>
        </div>
        <div class="text-caption text-medium-emphasis pt-3">
          作业目标已按授课规则过滤：一、二班小科可选行政班，走班科目只显示对应教学班。
        </div>
      </details>
      <v-btn
        class="mb-4"
        :disabled="!form.targetWorkspaceIds.length"
        :prepend-icon="currentTargetsFavorite ? 'mdi-star' : 'mdi-star-outline'"
        size="small"
        variant="text"
        @click="toggleCurrentTargetsFavorite"
      >
        {{ currentTargetsFavorite ? "取消收藏当前目标" : "收藏当前目标组合" }}
      </v-btn>

      <v-row>
        <v-col
          cols="12"
          md="4"
        >
          <v-text-field
            v-model="form.publishAt"
            label="发布时间"
            type="datetime-local"
            variant="outlined"
          />
        </v-col>
        <v-col
          cols="12"
          md="4"
        >
          <v-text-field
            v-if="form.type === 'ASSIGNMENT' && !form.noHomework"
            v-model="form.dueAt"
            label="截止时间（可选）"
            type="datetime-local"
            variant="outlined"
          />
          <v-text-field
            v-else-if="form.type === 'NOTICE'"
            v-model="form.expiresAt"
            hint="留空时默认在发布一天后的同一时间自动消失"
            label="自动失效时间（可选）"
            persistent-hint
            type="datetime-local"
            variant="outlined"
          />
        </v-col>
        <v-col
          cols="12"
          md="4"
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

      <v-switch
        v-if="form.type === 'NOTICE'"
        :model-value="form.priority !== 'MINOR' || form.popupEnabled"
        :disabled="form.priority !== 'MINOR'"
        color="primary"
        label="网页大屏与 NPEduTools 弹窗提示"
        :hint="form.priority === 'MINOR' ? '此开关同时控制网页大屏与已连接的 NPEduTools；关闭后仍可接收通知，网页使用 Teams 默认提示音' : '普通、重要、紧急通知在网页大屏与已连接的 NPEduTools 中均须弹窗提示'"
        persistent-hint
        class="mb-4"
        @update:model-value="form.popupEnabled = $event"
      />

      <v-card
        class="publication-preview mb-4"
        color="primary"
        variant="tonal"
      >
        <v-card-title class="d-flex align-center text-subtitle-1 font-weight-bold pb-1">
          <v-icon
            class="mr-2"
            icon="mdi-eye-outline"
          />
          发布目标预览
        </v-card-title>
        <v-card-text class="pt-2">
          <div class="d-flex flex-wrap ga-2 mb-3">
            <v-chip
              :prepend-icon="form.type === 'ASSIGNMENT' ? 'mdi-book-open-page-variant' : 'mdi-bullhorn-outline'"
              size="small"
              variant="flat"
            >
              {{ form.type === "ASSIGNMENT" ? (selectedSubject?.name || "未选择科目") : "通知" }}
            </v-chip>
            <v-chip
              :color="priorityPreview.color"
              size="small"
              variant="tonal"
            >
              {{ priorityPreview.label }}
            </v-chip>
            <v-chip
              prepend-icon="mdi-clock-outline"
              size="small"
              variant="tonal"
            >
              {{ publishTimePreview }}
            </v-chip>
          </div>
          <div
            v-if="selectedTargets.length"
            class="mb-2"
          >
            <div class="font-weight-bold mb-2">
              将发布到 {{ selectedTargets.length }} 个班级/教学班
            </div>
            <div class="d-flex flex-wrap ga-2">
              <v-chip
                v-for="target in selectedTargets"
                :key="target.id"
                :prepend-icon="target.type === 'ADMIN_CLASS' ? 'mdi-home-group' : 'mdi-account-group-outline'"
                size="small"
                variant="outlined"
              >
                {{ target.name }} · {{ target.type === "ADMIN_CLASS" ? "行政班" : "走班" }}
              </v-chip>
            </div>
          </div>
          <v-alert
            v-else
            density="compact"
            type="warning"
            variant="tonal"
          >
            尚未选择发布目标，正式发布前需要至少选择一个班级。
          </v-alert>
          <div class="text-caption text-medium-emphasis mt-3">
            {{ lifecyclePreview }}
          </div>
        </v-card-text>
      </v-card>

      <v-alert
        v-if="duplicateWarning"
        class="mb-3"
        color="warning"
        icon="mdi-content-duplicate"
        title="这项作业可能已经发布过"
        variant="tonal"
      >
        <div>{{ duplicateWarning.message }}。系统没有保存本次内容。</div>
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
            size="small"
            variant="text"
            @click="duplicateWarning = null"
          >
            返回修改
          </v-btn>
          <v-btn
            :loading="duplicateStatus === 'DRAFT' ? saving : publishing"
            prepend-icon="mdi-send-check-outline"
            size="small"
            variant="flat"
            @click="submit(duplicateStatus, true)"
          >
            确认仍然{{ duplicateStatus === "DRAFT" ? "保存" : "发布" }}
          </v-btn>
        </div>
      </v-alert>

      <v-alert
        v-if="conflict"
        class="mb-3"
        color="warning"
        icon="mdi-source-branch-sync"
        title="内容已在其他设备更新"
        variant="tonal"
      >
        <div>{{ conflictMessage }}</div>
        <v-btn
          v-if="!conflict.latestPublication"
          :disabled="requestBusy"
          size="small"
          variant="text"
          @click="retryComparison"
        >
          重新核对
        </v-btn>
        <div
          v-if="publicationConflictRows.length"
          class="conflict-comparison mt-3"
        >
          <div class="conflict-comparison__header">
            <strong>发生差异的字段</strong>
            <span>服务器最新版 / 我的输入</span>
          </div>
          <div
            v-for="row in publicationConflictRows"
            :key="row.key"
            class="conflict-comparison__row"
          >
            <div class="font-weight-bold">
              {{ row.label }}
            </div>
            <div class="conflict-comparison__server">
              服务器：{{ conflictValue(row, "currentValue") }}
            </div>
            <div class="conflict-comparison__local">
              我的：{{ conflictValue(row, "localValue") }}
            </div>
          </div>
        </div>
        <div class="d-flex flex-wrap ga-2 mt-3">
          <v-btn
            :loading="conflictReloading"
            prepend-icon="mdi-cloud-download-outline"
            size="small"
            variant="flat"
            @click="reloadLatest"
          >
            放弃本机输入并载入最新版
          </v-btn>
          <v-btn
            v-if="conflict.latestPublication"
            :loading="conflictApplying"
            prepend-icon="mdi-source-merge"
            size="small"
            variant="tonal"
            @click="applyLocalOnLatest"
          >
            以我的输入生成新版本
          </v-btn>
          <v-btn
            :loading="conflictCopying"
            prepend-icon="mdi-content-copy"
            size="small"
            variant="tonal"
            @click="saveConflictCopy"
          >
            将本机输入另存为草稿
          </v-btn>
        </div>
      </v-alert>

      <v-checkbox
        v-if="reuseDraft"
        v-model="reuseDatesConfirmed"
        label="已重新核对截止时间（可留空）和携带日期"
        hide-details
        class="mb-4"
      />
      <v-alert
        v-if="saveNotice"
        class="mb-3"
        type="info"
        variant="tonal"
      >
        {{ saveNotice }}
      </v-alert>
      <v-alert
        v-if="localError"
        class="mb-3"
        type="error"
        variant="tonal"
      >
        {{ localError }}
      </v-alert>
    </v-card-text>

    <v-card-actions class="pa-5 pt-0 flex-wrap ga-2">
      <v-btn
        v-if="form.type === 'ASSIGNMENT'"
        :disabled="requestBusy"
        prepend-icon="mdi-monitor-eye"
        variant="tonal"
        @click="openScreenPreview"
      >
        预览大屏效果
      </v-btn>
      <v-btn
        v-if="isEditing"
        :disabled="requestBusy"
        variant="text"
        @click="cancelEditing"
      >
        取消编辑
      </v-btn>
      <v-spacer />
      <v-btn
        v-if="!isEditing || editingBase.status === 'DRAFT'"
        :disabled="Boolean(conflict || duplicateWarning || requestBusy || store.teacherRulesLoading || store.teacherRecovery)"
        :loading="saving"
        variant="tonal"
        @click="submit('DRAFT')"
      >
        保存草稿
      </v-btn>
      <v-btn
        :disabled="Boolean(conflict || duplicateWarning || requestBusy || store.teacherRulesLoading || store.teacherRecovery)"
        :loading="publishing"
        color="primary"
        prepend-icon="mdi-send"
        variant="elevated"
        @click="submit('PUBLISHED')"
      >
        {{ publishButtonLabel }}
      </v-btn>
    </v-card-actions>
  </v-card>
</template>

<script setup>
import {computed, defineAsyncComponent, nextTick, onUnmounted, reactive, ref, watch} from "vue";
import {useNow} from "@vueuse/core";
import {registerAppReloadBlocker} from "@/utils/appReloadProtection";
import {publicationDraftInput} from "@/utils/publicationDraft";
import {submissionOf, optionalHomeworkOf} from "@/utils/homeworkInstructions";
import {preparationOf} from "@/utils/homeworkPreparation";
import HandwritingTextInput from "@/features/handwriting/HandwritingTextInput.vue";
import {createTextInputTarget} from "@/utils/textInputTarget";
import HomeworkQuickInputBar from "@/components/v2/HomeworkQuickInputBar.vue";
import {useClassworksV2Store} from "@/stores/classworksV2";
import {isAmbiguousPublishError} from "@/utils/teacherPublicationRequest";
import {describeApiError, getAccountTokens} from "@/utils/classworksV2Client";
import {nativeNoticeLengthIssue} from "@/utils/nativeNoticeDelivery";
import {todayBoardDate} from "@/utils/boardDate";
import {
  teacherTargetCombinationId,
} from "@/utils/teacherTargetPreferences";
import {insertHomeworkQuickInput, sanitizeHomeworkQuickInputs} from "@/utils/homeworkQuickInputs";
import {buildConflictComparison, PUBLICATION_CONFLICT_FIELDS} from "@/utils/conflictComparison";
import {isNoticeExpired, publicationPriorityMeta} from "@/utils/publicationStatus";
import {
  publicationConflictMessage,
  publicationConflictState,
} from "@/utils/publicationConflict";
import {
  duplicateAssignmentDescription,
  publicationDuplicateState,
} from "@/utils/publicationDuplicate";
import {chooseAction, confirmAction} from "@/utils/actionDialog";
import {isNoHomework, NO_HOMEWORK_TITLE, NO_HOMEWORK_CONTENT} from "@/utils/noHomework";

const props = defineProps({
  editingPublication: {
    type: Object,
    default: null,
  },
  confirmAfterSave: Boolean,
  reuseDraft: {type: Object, default: null},
  validateReuse: {type: Function, default: null},
});
const emit = defineEmits(["published", "cancel", "reload-latest", "draft-blocked"]);
const store = useClassworksV2Store();
const editingBase = ref(null);
const nativeNoticeLimit = computed(() => nativeNoticeLengthIssue(editingBase.value));
let editorGeneration = 0;
let mounted = true;
const saving = ref(false);
const publishing = ref(false);
const localError = ref("");
const saveNotice = ref("");
const conflict = ref(null);

const conflictReloading = ref(false);
const conflictCopying = ref(false);
const conflictApplying = ref(false);
const duplicateWarning = ref(null);
const duplicateStatus = ref("PUBLISHED");
const requestBusy = computed(() => saving.value || publishing.value || conflictApplying.value || conflictCopying.value || conflictReloading.value);
const reuseDatesConfirmed = ref(false);
const contentInput = ref(null);
const optionalInput = ref(null);
const TeacherHomeworkTemplates = defineAsyncComponent(() => import("@/components/v2/TeacherHomeworkTemplates.vue"));
const PublicationScreenPreview = defineAsyncComponent(() => import("@/components/v2/PublicationScreenPreview.vue"));
const screenPreview = ref(null);
const templatesOpen = ref(false), templateApplying = ref(false);
const templatesDisabled = computed(() => Boolean(requestBusy.value || conflict.value || duplicateWarning.value || form.noHomework || form.type !== "ASSIGNMENT"));
async function applyTemplate(input) {
  if (templateApplying.value || templatesDisabled.value) return;
  const edit = captureEditor();
  templateApplying.value = true;
  try {
    if ((form.title || form.content || form.materials || form.submission || form.optionalContent) && !await confirmAction({title: "替换当前作业内容？", message: "将替换标题、正文、选做内容、提交说明和需带物品，模板中的空字段也会清空对应内容。携带日期将清空，含物品时请重新选择。班级、科目、作业日期和截止时间保持当前设置。", confirmText: "替换内容"})) return;
    if (!edit.unchanged() || !templatesOpen.value || templatesDisabled.value) return;
    form.title = input.title; form.content = input.content;
    form.submission = input.submission;
    form.optionalContent = input.optionalContent || ""; optionalExpanded.value = Boolean(form.optionalContent);
    form.materials = input.materials;
    form.materialsDate = "";
    templatesOpen.value = false;
  } finally { templateApplying.value = false; }
}
let previousHomework = null;
const optionalExpanded = ref(false);
let originalContentJson = null;

function setNoHomework(value) {
  if (value) {
    previousHomework = {title: form.title, content: form.content, dueAt: form.dueAt};
    Object.assign(form, {title: NO_HOMEWORK_TITLE, content: NO_HOMEWORK_CONTENT, dueAt: ""});
  } else {
    Object.assign(form, previousHomework || {title: "", content: "", dueAt: ""});
    previousHomework = null;
  }
  form.noHomework = Boolean(value);
}

function localDateTime(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function formatPreviewDateTime(date) {
  if (Number.isNaN(date.getTime())) return "时间未填写";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

const form = reactive({
  noHomework: false,
  type: "ASSIGNMENT",
  subjectId: "",
  targetWorkspaceIds: [],
  title: "",
  content: "",
  boardDate: todayBoardDate(),
  publishAt: localDateTime(),
  dueAt: "",
  materials: "",
  materialsDate: "",
  submission: "",
  optionalContent: "",
  correctionReason: "",
  expiresAt: "",
  priority: "NORMAL",
  popupEnabled: false,
});
const credentialEpoch = ref(0);
function credentialChanged(event) {
  // Access-token renewal retains the login. A new/cleared refresh token does
  // not, even when another tab later restores the original token pair.
  if (event.key === null || event.key === "classworks-v2-refresh-token") credentialEpoch.value++;
}
window.addEventListener("storage", credentialChanged);
onUnmounted(() => window.removeEventListener("storage", credentialChanged));
const textTargets = Object.fromEntries(["content", "optionalContent"].map(field => [field, createTextInputTarget({
  limit: field === "optionalContent" ? 6000 : Infinity,
  read: () => form[field], write: value => { form[field] = value; },
  label: () => `${store.teacherSubjects.find(s => s.id === form.subjectId)?.name || "未选择科目"} · ${form.targetWorkspaceIds.map(id => store.teacherWorkspaces.find(w => w.id === id)?.name || id).join("、") || "未选择班级"} · ${form.boardDate}`,
  textarea: () => (field === "content" ? contentInput : optionalInput).value?.$el?.querySelector("textarea"),
  disabled: () => form.type !== "ASSIGNMENT" || form.noHomework || Boolean(requestBusy.value || conflict.value || duplicateWarning.value),
  context: () => ["teacher", field, store.account?.id, store.teacherSessionVersion, editorGeneration,
    getAccountTokens().refreshToken, credentialEpoch.value,
    props.editingPublication?.id, editingBase.value?.revision, form.type, form.noHomework, form.subjectId,
    [...form.targetWorkspaceIds].sort(), form.boardDate],
})]));
const cleanForm = ref("");
const hasUnsavedChanges = computed(() => JSON.stringify(form) !== cleanForm.value);
const submittedFormSnapshot = ref("");
const canSwitchDuringSave = computed(() => Boolean(
  (saving.value || publishing.value)
  && submittedFormSnapshot.value
  && JSON.stringify(form) === submittedFormSnapshot.value
));
const canSaveDraft = computed(() => (!editingBase.value || editingBase.value.status === "DRAFT")
  && !conflict.value && !duplicateWarning.value && !store.teacherRulesLoading && !store.teacherRecovery);
defineExpose({requestBusy, hasUnsavedChanges, canSwitchDuringSave, confirmLeave});
watch(() => [store.account?.id, store.teacherSessionVersion, credentialEpoch.value, props.editingPublication, form.type, form.noHomework], () => { templatesOpen.value = false; screenPreview.value = null; }, {flush: "sync"});
const releaseReloadProtection = registerAppReloadBlocker(() => {
  if (saving.value || publishing.value || conflictApplying.value || conflictCopying.value || conflictReloading.value) {
    return "正在保存或载入发布内容，请等待完成后再刷新。";
  }
  return hasUnsavedChanges.value ? "教师编辑器中有未保存的内容，请先保存草稿或完成发布，再刷新。" : "";
});
onUnmounted(() => { mounted = false; editorGeneration++; releaseReloadProtection(); });

const priorities = computed(() => [
  ...(form.type === "NOTICE" ? [{title: "次要", value: "MINOR"}] : []),
  {title: "普通", value: "NORMAL"},
  {title: "重要", value: "IMPORTANT"},
  {title: "紧急", value: "URGENT"},
]);

const eligibleTargets = computed(() =>
  store.eligibleTeacherWorkspaces(form.type, form.subjectId),
);
const selectedTargets = computed(() => {
  const byId = new Map(eligibleTargets.value.map((workspace) => [workspace.id, workspace]));
  return form.targetWorkspaceIds.map((id) => byId.get(id)).filter(Boolean);
});
const selectedSubject = computed(() => store.teacherSubjects.find((item) => item.id === form.subjectId));
const priorityPreview = computed(() => publicationPriorityMeta(form.priority));
const now = useNow({interval: 1000});
const expiredNotice = computed(() => isNoticeExpired({type: form.type,
  expiresAt: form.expiresAt || new Date(new Date(form.publishAt).getTime() + 86400000)}, now.value));
const publishTimePreview = computed(() => {
  if (expiredNotice.value) return "通知已过期，保存后不会显示；如需再次展示，请调整失效时间";
  const time = new Date(form.publishAt);
  if (Number.isNaN(time.getTime())) return "发布时间未填写";
  return time.getTime() <= now.value.getTime() + 60_000
    ? "发布后立即显示"
    : `${formatPreviewDateTime(time)}开始显示`;
});
const lifecyclePreview = computed(() => {
  if (form.type === "ASSIGNMENT") {
    const board = form.boardDate ? `显示在 ${form.boardDate} 作业板` : "未选择作业板日期";
    return form.dueAt
      ? `${board}，截止 ${formatPreviewDateTime(new Date(form.dueAt))}`
      : `${board}，未设置截止时间`;
  }
  if (form.expiresAt) {
    return expiredNotice.value ? `通知已于 ${formatPreviewDateTime(new Date(form.expiresAt))} 停止显示`
      : `通知将在 ${formatPreviewDateTime(new Date(form.expiresAt))} 自动停止显示`;
  }
  const publishAt = new Date(form.publishAt);
  if (Number.isNaN(publishAt.getTime())) return "填写发布时间后，将默认显示一天";
  const defaultExpiry = new Date(publishAt.getTime() + 24 * 60 * 60 * 1000);
  return `未指定失效时间，将在 ${formatPreviewDateTime(defaultExpiry)} 自动停止显示`;
});
const correctionEligible = computed(() => form.type === "ASSIGNMENT" && editingBase.value?.status === "PUBLISHED");
const isEditing = computed(() => Boolean(editingBase.value));
const publishButtonLabel = computed(() => {
  if (isEditing.value && props.confirmAfterSave) return "保存修改并确认";
  if (isEditing.value && editingBase.value.status === "PUBLISHED") return "保存修改";
  return "正式发布";
});
const conflictMessage = computed(() => publicationConflictMessage(conflict.value));
function conflictDraft(status) {
  try {
    return {input: publicationDraftInput(form, originalContentJson, status, correctionEligible.value)};
  } catch (error) {
    return {error: error.message};
  }
}
const currentDraft = computed(() => conflict.value ? conflictDraft(conflict.value.status) : {});
const publicationConflictRows = computed(() => !currentDraft.value.input || !conflict.value?.latestPublication ? [] : buildConflictComparison(
  currentDraft.value.input,
  conflict.value?.latestPublication,
  PUBLICATION_CONFLICT_FIELDS,
));
const targetPreferences = computed(() => store.teacherTargetPreferences);
const quickInputs = computed(() => {
  const subject = store.teacherSubjects.find((item) => item.id === form.subjectId);
  return sanitizeHomeworkQuickInputs(store.teacherHomeworkSettingsBySchool[subject?.schoolId]?.quickInputs);
});
const currentTargetCombination = computed(() => ({
  type: form.type,
  subjectId: form.type === "ASSIGNMENT" ? form.subjectId : null,
  targetWorkspaceIds: form.targetWorkspaceIds,
}));
const currentTargetsFavorite = computed(() => {
  const id = teacherTargetCombinationId(currentTargetCombination.value);
  return Boolean(id && targetPreferences.value.favorites.some(
    (item) => teacherTargetCombinationId(item) === id,
  ));
});
const targetShortcuts = computed(() => {
  const allowed = new Map(eligibleTargets.value.map((workspace) => [workspace.id, workspace]));
  const favorites = new Set(targetPreferences.value.favorites.map(teacherTargetCombinationId));
  const combined = [...targetPreferences.value.favorites, ...targetPreferences.value.recent];
  const seen = new Set();
  return combined.filter((item) => {
    const id = teacherTargetCombinationId(item);
    if (seen.has(id) || item.type !== form.type || item.subjectId !== (form.subjectId || null)) return false;
    if (!item.targetWorkspaceIds.every((workspaceId) => allowed.has(workspaceId))) return false;
    seen.add(id);
    return true;
  }).map((item) => ({
    ...item,
    id: teacherTargetCombinationId(item),
    favorite: favorites.has(teacherTargetCombinationId(item)),
    label: item.targetWorkspaceIds.map((id) => allowed.get(id)?.name).filter(Boolean).join("＋"),
  }));
});

watch([() => form.type, () => form.subjectId], () => {
  if (form.type !== "NOTICE" && form.priority === "MINOR") form.priority = "NORMAL";
  const allowed = new Set(eligibleTargets.value.map((item) => item.id));
  form.targetWorkspaceIds = form.targetWorkspaceIds.filter((id) => allowed.has(id));
  if (form.type === "NOTICE") {
    if (form.noHomework) setNoHomework(false);
    form.subjectId = "";
  }
});
watch(form, () => {
  duplicateWarning.value = null;
}, {deep: true});

watch(() => props.editingPublication, (publication) => {
  editorGeneration++;
  editingBase.value = publication;
  conflict.value = null;
  duplicateWarning.value = null;
  localError.value = "";
  saveNotice.value = "";
  if (!publication) {
    reset();
    return;
  }
  form.type = publication.type;
  previousHomework = null;
  originalContentJson = publication.contentJson?.kind === "NO_HOMEWORK" ? null : publication.contentJson || null;
  form.noHomework = isNoHomework(publication);
  form.subjectId = publication.subjectId || "";
  form.targetWorkspaceIds = publication.targets?.map((target) => target.workspaceId) || [];
  form.title = publication.title || "";
  form.content = publication.content || "";
  form.submission = submissionOf(publication);
  form.optionalContent = optionalHomeworkOf(publication);
  optionalExpanded.value = Boolean(form.optionalContent);
  form.correctionReason = "";
  form.materials = preparationOf(publication)?.text || "";
  form.materialsDate = preparationOf(publication)?.date || "";
  form.boardDate = publication.boardDate
    ? String(publication.boardDate).slice(0, 10)
    : todayBoardDate(new Date(publication.publishAt));
  form.publishAt = localDateTime(new Date(publication.publishAt));
  form.dueAt = publication.dueAt ? localDateTime(new Date(publication.dueAt)) : "";
  form.expiresAt = publication.expiresAt ? localDateTime(new Date(publication.expiresAt)) : "";
  form.priority = publication.priority;
  form.popupEnabled = publication.contentJson?.popupEnabled === true;
  cleanForm.value = JSON.stringify(form);
}, {immediate: true});

watch(() => props.reuseDraft, (draft) => {
  if (!draft) return;
  editorGeneration++;
  reset();
  editingBase.value = null;
  Object.assign(form, draft);
  form.targetWorkspaceIds = [...draft.targetWorkspaceIds];
  optionalExpanded.value = Boolean(form.optionalContent);
  reuseDatesConfirmed.value = false;
}, {immediate: true});
watch(() => [form.dueAt, form.materialsDate, form.materials, form.noHomework, form.boardDate, form.publishAt], () => {
  reuseDatesConfirmed.value = false;
});

function captureEditor() {
  const generation = editorGeneration;
  const accountVersion = store.teacherSessionVersion;
  const accountId = store.account?.id;
  const refreshToken = getAccountTokens().refreshToken;
  const credentials = credentialEpoch.value;
  const source = props.editingPublication;
  const serialized = JSON.stringify(form);
  // Another tab can replace credentials before this store bootstraps, or return
  // to the original login while an old request waits. Such replies no longer
  // own this editor; ordinary access-token renewal keeps the same login.
  const alive = () => mounted && accountVersion === store.teacherSessionVersion
    && accountId === store.account?.id && credentials === credentialEpoch.value
    && refreshToken === getAccountTokens().refreshToken;
  const current = () => alive() && generation === editorGeneration && source === props.editingPublication;
  return {
    alive, current, unchanged: () => current() && JSON.stringify(form) === serialized,
    serialized, base: editingBase.value ? JSON.parse(JSON.stringify(editingBase.value)) : null,
    targets: JSON.parse(JSON.stringify(currentTargetCombination.value)),
    confirmAfterSave: props.confirmAfterSave === true,
  };
}

function completeSave(publication, edit, details) {
  if (!edit.alive()) return;
  const clearEditor = edit.unchanged();
  if (clearEditor) {
    reset();
    editingBase.value = null;
  } else if (edit.current()) {
    // Keep later input, but the next save must use the revision/ID that was actually saved.
    editingBase.value = publication;
    originalContentJson = publication.contentJson?.kind === "NO_HOMEWORK" ? null : publication.contentJson || null;
    const savedForm = JSON.parse(edit.serialized);
    // Consume only the submitted reason. A reason typed while saving belongs
    // to the next edit and must survive this older request's completion.
    if (form.correctionReason === savedForm.correctionReason) form.correctionReason = "";
    cleanForm.value = JSON.stringify({...savedForm, correctionReason: ""});
  }
  if (edit.current()) {
    conflict.value = null;
  }
  if (edit.current()) saveNotice.value = clearEditor ? "" : "本次提交已保存；之后输入的修改仍未保存。";
  emit("published", publication, {...details, clearEditor, confirmAfterSave: edit.confirmAfterSave});
  return clearEditor;
}

// A completed request only permits leaving if it saved this exact editor snapshot.
let deciding = false;
async function confirmLeave() {
  if (deciding || requestBusy.value) return false;
  if (!hasUnsavedChanges.value) return true;
  const edit = captureEditor();
  const offerDraft = canSaveDraft.value;
  deciding = true;
  try {
    const choice = await chooseAction({
      title: "还有修改未保存",
      message: offerDraft ? "可以将当前内容保存到教师草稿，稍后继续编辑。"
        : "当前修改无法直接保存为草稿。请返回编辑区处理，或放弃本次修改。",
      cancelText: "继续编辑",
      alternativeText: offerDraft ? "放弃修改" : "",
      confirmText: offerDraft ? "保存草稿并离开" : "放弃修改",
      color: offerDraft ? "primary" : "error",
    });
    if (!choice || !edit.unchanged() || requestBusy.value) return false;
    if (!offerDraft || choice === "alternative") return true;
    if (!canSaveDraft.value) return false;
    const saved = await submit("DRAFT");
    if (saved === true && edit.alive() && !hasUnsavedChanges.value) return true;
    if (edit.alive()) emit("draft-blocked", localError.value || saveNotice.value || "请先核对编辑区中的提示");
    return false;
  } finally {
    deciding = false;
  }
}

async function cancelEditing() {
  if (!await confirmLeave()) return;
  editorGeneration++;
  editingBase.value = null;
  reset();
  conflict.value = null;
  localError.value = "";
  saveNotice.value = "";
  emit("cancel");
}

function targetSubtitle(workspace) {
  const kind = workspace.type === "ADMIN_CLASS" ? "行政班" : "走班教学班";
  return `${kind} · ${workspace.term?.school?.name || ""}`;
}

function applyTargetShortcut(shortcut) {
  form.targetWorkspaceIds = [...shortcut.targetWorkspaceIds];
}

function toggleCurrentTargetsFavorite() {
  store.toggleTeacherTargetFavorite(currentTargetCombination.value);
}

async function insertQuickInput(item) {
  const textarea = contentInput.value?.$el?.querySelector("textarea");
  const result = insertHomeworkQuickInput(
    form.content,
    textarea?.selectionStart,
    textarea?.selectionEnd,
    item,
  );
  form.content = result.value;
  await nextTick();
  const nextTextarea = contentInput.value?.$el?.querySelector("textarea");
  nextTextarea?.focus();
  nextTextarea?.setSelectionRange(result.cursor, result.cursor);
}

function reset() {
  form.popupEnabled = false;
  form.noHomework = false;
  previousHomework = null;
  originalContentJson = null;
  form.targetWorkspaceIds = [];
  form.title = "";
  form.content = "";
  form.boardDate = todayBoardDate();
  form.dueAt = "";
  form.materials = "";
  form.materialsDate = "";
  form.submission = "";
  form.optionalContent = ""; optionalExpanded.value = false;
  form.correctionReason = "";
  screenPreview.value = null;
  form.expiresAt = "";
  form.publishAt = localDateTime();
  cleanForm.value = JSON.stringify(form);
}

function openScreenPreview() {
  localError.value = "";
  try {
    const input = publicationDraftInput(form, originalContentJson, "PUBLISHED", correctionEligible.value);
    if (!selectedSubject.value) throw new Error("科目已不可用，请重新选择科目");
    if (selectedTargets.value.length !== input.targetWorkspaceIds.length) throw new Error("部分发布目标已不可用，请重新选择班级");
    screenPreview.value = JSON.parse(JSON.stringify({
      publication: {...input, id: "local-preview", revision: 1, subject: selectedSubject.value, author: {name: store.account?.name || "教师"}},
      targets: selectedTargets.value, timing: publishTimePreview.value,
    }));
  } catch (error) { localError.value = error.message; }
}

async function submit(status, allowDuplicate = false) {
  if (requestBusy.value || store.teacherRulesLoading || store.teacherRecovery) return;
  localError.value = "";
  saveNotice.value = "";
  if (props.reuseDraft && !reuseDatesConfirmed.value) {
    localError.value = "请重新核对截止时间和携带日期，并勾选确认。";
    return;
  }
  if (form.type === "ASSIGNMENT" && !form.subjectId) {
    localError.value = "作业必须选择科目";
    return;
  }
  if (!form.targetWorkspaceIds.length) {
    localError.value = "请至少选择一个发布目标";
    return;
  }
  if (status === "PUBLISHED" && !form.title.trim() && !form.content.trim()) {
    localError.value = "标题和正文不能同时为空";
    return;
  }
  if (!form.publishAt || !Number.isFinite(new Date(form.publishAt).getTime())) {
    localError.value = "请填写有效的发布时间";
    return;
  }
  if (form.type === "ASSIGNMENT" && form.dueAt && !Number.isFinite(new Date(form.dueAt).getTime())) {
    localError.value = "请填写有效的截止时间，或留空";
    return;
  }
  if (form.type === "NOTICE" && form.expiresAt && !Number.isFinite(new Date(form.expiresAt).getTime())) {
    localError.value = "请填写有效的自动失效时间，或留空";
    return;
  }
  const flag = status === "DRAFT" ? saving : publishing;
  const edit = captureEditor();
  let submittedInput = null;
  submittedFormSnapshot.value = edit.serialized;
  flag.value = true;
  try {
    if (props.reuseDraft && props.validateReuse) {
      await props.validateReuse();
      if (!edit.unchanged()) return;
    }
    const operation = edit.base ? "updated" : "created";
    const input = {...publicationDraftInput(form, originalContentJson, status, correctionEligible.value),
      ...(allowDuplicate ? {allowDuplicate: true} : {})};
    submittedInput = input;
    const publication = edit.base
      ? await store.updatePublication(edit.base, input)
      : await store.publish(input);
    if (!edit.alive()) return;
    store.rememberTeacherTargetCombination(edit.targets);
    return completeSave(publication, edit, {operation});
  } catch (error) {
    if (!edit.current()) return;
    const duplicate = publicationDuplicateState(error);
    if (duplicate && edit.unchanged()) {
      duplicateWarning.value = duplicate;
      duplicateStatus.value = status;
      conflict.value = null;
      localError.value = "";
      store.teacherError = "";
      return;
    }
    const nextConflict = publicationConflictState(error, edit.base?.revision);
    if (nextConflict && edit.base) {
      await compareLatest(edit, nextConflict, status);
    } else {
      localError.value = submittedInput ? saveError(error) : error.message;
      if (!edit.unchanged()) localError.value += " 本次提交后的输入仍保留在这里。";
    }
  } finally {
    flag.value = false;
    submittedFormSnapshot.value = "";
  }
}

function saveError(error) {
  if (error.receiptUnknown || ((error.response || error.isAxiosError) && isAmbiguousPublishError(error))) {
    return "暂时无法确认提交结果，输入已保留。请先核对发布记录，避免重复发布。";
  }
  if ([404, 410].includes(error.response?.status)) return "原内容可能已被删除，请核对发布记录和回收站。";
  return describeApiError(error, "保存发布内容失败，请稍后重试");
}

async function compareLatest(edit, state, status) {
  store.teacherError = "";
  localError.value = "";
  try {
    const latestPublication = await store.latestPublication(edit.base.id, "teacher");
    if (!edit.current()) return;
    if (latestPublication?.id !== edit.base.id || !Number.isSafeInteger(latestPublication.revision) ||
        latestPublication.revision < state.latestRevision) throw new Error("版本不匹配");
    conflict.value = {...state, latestRevision: latestPublication.revision, latestPublication, status};
  } catch (error) {
    if (!edit.current()) return;
    conflict.value = {...state, status};
    localError.value = [404, 410].includes(error.response?.status)
      ? "原内容可能已被删除，请核对回收站。当前输入可以另存为草稿。"
      : "暂时无法取得最新版本，输入已保留。请稍后重新核对或另存为草稿。";
  }
}

function conflictValue(row, key) {
  const value = row[key];
  if (row.key === "subjectId") {
    return store.teacherSubjects.find((item) => item.id === value)?.name || value;
  }
  if (row.key === "targetWorkspaceIds") {
    const names = String(value).split("、").map((id) =>
      store.teacherWorkspaces.find((item) => item.id === id)?.name || id);
    return names.join("、");
  }
  if (row.key === "priority") return publicationPriorityMeta(value).label;
  return value;
}

async function applyLocalOnLatest() {
  if (requestBusy.value || !conflict.value?.latestPublication) return;
  if (currentDraft.value.error) { localError.value = currentDraft.value.error; return; }
  const status = conflict.value.status;
  const edit = captureEditor();
  const base = JSON.parse(JSON.stringify(conflict.value.latestPublication));
  const input = JSON.parse(JSON.stringify(currentDraft.value.input));
  if (!await confirmAction({
    title: "用当前输入生成新版本",
    message: "服务器当前版本会保留，你的输入将保存为下一个新版本。",
    confirmText: "保存新版本",
    color: "warning",
  })) return;
  if (!edit.unchanged()) return;
  conflictApplying.value = true;
  localError.value = "";
  try {
    const updated = await store.updatePublication(base, input);
    completeSave(updated, edit, {operation: "updated", conflictResolved: true});
  } catch (error) {
    if (!edit.current()) return;
    const nextConflict = publicationConflictState(error, base.revision);
    if (nextConflict) await compareLatest(edit, nextConflict, status);
    else localError.value = saveError(error);
  } finally {
    conflictApplying.value = false;
  }
}

async function retryComparison() {
  if (requestBusy.value || !conflict.value) return;
  conflictReloading.value = true;
  try {
    await compareLatest(captureEditor(), conflict.value, conflict.value.status);
  } finally { conflictReloading.value = false; }
}

async function reloadLatest() {
  if (requestBusy.value || !editingBase.value || !conflict.value) return;
  const edit = captureEditor();
  if (!await confirmAction({
    title: "载入服务器最新版",
    message: "当前表单输入会被替换。需要保留时，请先将其另存为草稿。",
    confirmText: "载入最新版",
    color: "warning",
  })) return;
  if (!edit.unchanged()) return;
  conflictReloading.value = true;
  try {
    const latest = await store.latestPublication(edit.base.id, "teacher");
    if (!edit.unchanged()) return;
    emit("reload-latest", latest);
  } catch (error) {
    if (!edit.unchanged()) return;
    localError.value = error.response?.data?.message || error.message || "载入最新版失败";
  } finally {
    conflictReloading.value = false;
  }
}

async function saveConflictCopy() {
  if (requestBusy.value || !conflict.value) return;
  const edit = captureEditor();
  const {input, error} = conflictDraft("DRAFT");
  if (error) { localError.value = error; return; }
  conflictCopying.value = true;
  localError.value = "";
  try {
    const copied = await store.publish(input);
    completeSave(copied, edit, {operation: "created"});
  } catch (error) {
    if (edit.current()) localError.value = saveError(error);
  } finally {
    conflictCopying.value = false;
  }
}
</script>

<style scoped>
.composer-target-tools > summary { cursor: pointer; font-size: 0.875rem; }
.conflict-comparison {
  overflow: hidden;
  border: 1px solid rgba(var(--v-theme-warning), 0.35);
  border-radius: 12px;
}
.conflict-comparison__header,
.conflict-comparison__row {
  display: grid;
  gap: 8px;
  grid-template-columns: minmax(100px, 0.55fr) minmax(0, 1fr) minmax(0, 1fr);
  padding: 10px 12px;
}
.conflict-comparison__header {
  background: rgba(var(--v-theme-warning), 0.12);
}
.conflict-comparison__header span { grid-column: 2 / 4; }
.conflict-comparison__row + .conflict-comparison__row { border-top: 1px solid rgba(var(--v-border-color), 0.2); }
.conflict-comparison__server,
.conflict-comparison__local { overflow-wrap: anywhere; white-space: pre-wrap; }
.conflict-comparison__server { color: rgb(var(--v-theme-info)); }
.conflict-comparison__local { color: rgb(var(--v-theme-success)); }
@media (max-width: 600px) {
  .conflict-comparison__header,
  .conflict-comparison__row { grid-template-columns: 1fr; }
  .conflict-comparison__header span { grid-column: auto; }
}
</style>
