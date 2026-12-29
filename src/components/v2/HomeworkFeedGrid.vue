<template>
  <div
    ref="gridContainer"
    class="homework-feed-grid"
    :class="{
      'screen-feed': screenMode,
      'student-feed': completionEnabled,
      'screen-feed--compact': screenMode && settings.density === 'compact',
    }"
    :style="gridStyle"
  >
    <div
      v-for="publication in publications"
      :key="publication.id"
      ref="gridItems"
      class="publication-grid-item"
      :class="{'student-long': grouped && (publication.content?.length > 180 || correctionOf(publication).length > 120)}"
      :data-publication-type="publication.type"
    >
      <v-card
        :color="publication.type === 'NOTICE' ? priorityColor(publication.priority) : undefined"
        class="publication-card rounded-xl"
        :class="[
          dueCardClass(publication),
          {'publication-card--completed': isCompleted(publication)},
          {'publication-card--updated-after-completion': isUpdatedAfterCompletion(publication)},
        ]"
        :variant="publication.type === 'NOTICE' ? 'tonal' : screenMode ? 'flat' : 'elevated'"
      >
        <v-card-title
          v-if="showHeader(publication)"
          class="publication-title d-flex align-center flex-wrap"
        >
          <v-icon
            v-if="!grouped"
            class="publication-icon"
            :icon="publication.type === 'NOTICE' ? 'mdi-bullhorn-outline' : 'mdi-book-open-page-variant'"
          />
          <span v-if="!grouped">{{ publication.subject?.name || "通知" }}</span>
          <span
            v-if="!sharedClass && targetNames(publication)"
            class="target-name text-medium-emphasis"
          >
            {{ targetNames(publication) }}
          </span>
          <span
            v-if="grouped && publication.title"
            class="student-work-title"
          >{{ publication.title }}</span>
          <v-spacer />
          <v-chip
            v-if="isCompleted(publication)"
            color="success"
            prepend-icon="mdi-check-circle"
            size="small"
            title="此设备的完成标记"
            variant="tonal"
          >
            本机已完成
          </v-chip>
          <v-chip
            v-else-if="isUpdatedAfterCompletion(publication)"
            color="warning"
            prepend-icon="mdi-update"
            size="small"
            title="你标记完成后，教师又修改了这项作业"
            variant="tonal"
          >
            完成后有更新
          </v-chip>
          <v-chip
            v-if="indicatorVisibility(publication).showState"
            :color="publicationState(publication).color"
            size="small"
            variant="tonal"
          >
            <v-icon
              class="mr-1"
              :icon="publicationState(publication).icon"
              size="small"
            />
            {{ publicationState(publication).label }}
          </v-chip>
          <v-chip
            v-if="indicatorVisibility(publication).showPriority && (!completionEnabled || (publication.priority || 'NORMAL') !== 'NORMAL')"
            :color="priorityColor(publication.priority)"
            size="small"
            variant="tonal"
          >
            {{ priorityLabel(publication.priority) }}
          </v-chip>
        </v-card-title>
        <v-card-subtitle
          v-if="!grouped && publication.title"
          class="publication-subtitle font-weight-bold"
        >
          {{ publication.title }}
        </v-card-subtitle>
        <v-card-text class="publication-body">
          <p
            v-if="completionEnabled && correctionOf(publication)"
            class="student-correction mb-2"
          >
            <strong>更正说明</strong> {{ correctionOf(publication) }}
          </p>
          <component
            :is="screenMode && !previewMode && publication.type === 'ASSIGNMENT' ? 'button' : 'div'"
            class="publication-content"
            :class="{'publication-focus-trigger': screenMode && !previewMode && publication.type === 'ASSIGNMENT'}"
            :type="screenMode && !previewMode && publication.type === 'ASSIGNMENT' ? 'button' : undefined"
            :aria-label="screenMode && !previewMode && publication.type === 'ASSIGNMENT' ? `放大查看${publication.subject?.name || ''}作业` : undefined"
            @click="screenMode && !previewMode && publication.type === 'ASSIGNMENT' && $emit('focus', {publication, activator: $event.currentTarget})"
          >
            {{ requiredHomeworkContent(publication) }}
          </component>
          <SubmissionDetails :publication="publication" />
          <PreparationDetails :publication="publication" />
          <template v-if="hasMetadata(publication)">
            <v-divider class="publication-divider" />
            <div class="publication-metadata d-flex flex-wrap text-medium-emphasis">
              <span v-if="settings.showSecondaryMetadata && publicationSource(publication)">
                <v-icon
                  :size="screenMode ? 'x-small' : 'small'"
                  icon="mdi-account-outline"
                /> {{ publicationSource(publication) }}
              </span>
              <span v-if="settings.showSecondaryMetadata && publication.publishAt">
                <v-icon
                  size="small"
                  icon="mdi-clock-outline"
                /> {{ formatDateTime(publication.publishAt) }}
              </span>
              <span
                v-if="publication.type === 'ASSIGNMENT' && publication.dueAt"
              >
                <v-chip
                  :color="dueState(publication)?.color"
                  size="small"
                  variant="tonal"
                >
                  <v-icon
                    class="mr-1"
                    :size="screenMode ? 'x-small' : 'small'"
                    :icon="dueState(publication)?.icon"
                  />
                  {{ dueState(publication)?.label }} {{ formatDateTime(publication.dueAt) }}
                </v-chip>
              </span>
              <span
                v-if="publication.type === 'NOTICE' && publication.expiresAt"
                class="font-weight-bold"
              >
                <v-icon
                  size="small"
                  icon="mdi-timer-sand"
                /> 显示至 {{ formatDateTime(publication.expiresAt) }}
              </span>
            </div>
          </template>
          <div
            v-if="!previewMode && ((screenMode && (canEdit(publication) || publication.type === 'ASSIGNMENT')) || (completionEnabled && publication.type === 'ASSIGNMENT'))"
            class="publication-actions d-flex justify-end"
          >
            <v-btn
              v-if="screenMode && !previewMode && publication.type === 'ASSIGNMENT'"
              prepend-icon="mdi-magnify-plus-outline"
              size="small"
              variant="text"
              @click="$emit('focus', {publication, activator: $event.currentTarget})"
            >
              放大查看
            </v-btn>
            <template v-if="screenMode && canEdit(publication)">
              <v-btn
                icon="mdi-history"
                size="small"
                title="版本历史"
                variant="text"
                @click="$emit('history', publication)"
              />
              <v-btn
                prepend-icon="mdi-pencil-outline"
                size="small"
                variant="tonal"
                @click="$emit('edit', publication)"
              >
                修改
              </v-btn>
            </template>
            <v-btn
              v-if="completionEnabled && publication.type === 'ASSIGNMENT' && !isNoHomework(publication)"
              :aria-label="[completionLabel(publication), publication.subject?.name, targetNames(publication), publication.title || publication.content?.slice(0, 30)].filter(Boolean).join(' · ')"
              :color="isCompleted(publication) ? 'success' : undefined"
              :prepend-icon="isCompleted(publication) ? 'mdi-check-circle' : 'mdi-check-circle-outline'"
              size="small"
              :variant="isCompleted(publication) ? 'tonal' : 'text'"
              @click="$emit('toggle-complete', publication)"
            >
              {{ completionLabel(publication) }}
            </v-btn>
          </div>
        </v-card-text>
      </v-card>
    </div>
  </div>
</template>

<script setup>
import {correctionOf, requiredHomeworkContent} from "@/utils/homeworkInstructions";
import SubmissionDetails from "@/components/v2/SubmissionDetails.vue";
import PreparationDetails from "@/components/v2/PreparationDetails.vue";
import {computed, nextTick, onBeforeUnmount, onMounted, ref, watch} from "vue";
import {isNoHomework} from "@/utils/noHomework";
import {
  calculateScreenFeedColumns,
  sanitizeScreenDisplaySettings,
} from "@/utils/screenDisplaySettings";
import {assignmentDueState} from "@/utils/publicationFeed";
import {publicationDisplayState, publicationIndicatorVisibility} from "@/utils/publicationStatus";
import {
  isStudentHomeworkCompleted,
  isStudentHomeworkUpdatedAfterCompletion,
} from "@/utils/studentHomeworkCompletion";

const props = defineProps({
  publications: {type: Array, default: () => []},
  screenMode: Boolean,
  previewMode: Boolean,
  settings: {type: Object, default: () => ({showSecondaryMetadata: true})},
  canEdit: {type: Function, default: () => false},
  currentTime: {type: [Date, Number, String], default: () => new Date()},
  completionEnabled: Boolean,
  grouped: Boolean,
  sharedClass: {type: String, default: ""},
  completionRecords: {type: Object, default: () => ({})},
});
defineEmits(["edit", "history", "toggle-complete", "focus"]);

function publicationState(publication) {
  return props.previewMode ? {label: "尚未发布 · 预览", color: "info", icon: "mdi-eye-outline"} : publicationDisplayState(publication, {now: props.currentTime});
}

function indicatorVisibility(publication) {
  if (props.previewMode) return {showState: true, showPriority: true};
  return publicationIndicatorVisibility(publication, {
    now: props.currentTime,
    screenMode: props.screenMode,
  });
}

const gridContainer = ref(null);
const gridItems = ref([]);
const containerWidth = ref(0);
let resizeObserver;
let resizeFrame;
const resizeQueue = new Set();
const contentOwners = new WeakMap();

const gridStyle = computed(() => {
  if (!props.screenMode) return {
    "--feed-columns": "repeat(auto-fit, minmax(min(100%, 328px), 1fr))",
  };
  const settings = sanitizeScreenDisplaySettings(props.settings);
  const width = containerWidth.value || window.innerWidth;
  const autoColumns = calculateScreenFeedColumns(width, settings.fontScale);
  return {
    "--screen-font-scale": settings.fontScale / 100,
    "--feed-columns": settings.columns === "auto"
      ? `repeat(${autoColumns}, minmax(0, 1fr))`
      : `repeat(${settings.columns}, minmax(0, 1fr))`,
  };
});

function resizeGridItems(items) {
  const grid = gridContainer.value;
  if (!grid || !items.length) return;

  const styles = window.getComputedStyle(grid);
  const rowHeight = Number.parseFloat(styles.gridAutoRows) || 1;
  const rowGap = Number.parseFloat(styles.rowGap) || 0;
  // Preserve subject reading order; long content grows within its own column.
  items.filter(Boolean).forEach((item) => {
    if (item.style.gridColumnEnd) item.style.gridColumnEnd = "";
  });
  const measurements = items.map((item) => ({
    item,
    height: item?.firstElementChild?.getBoundingClientRect().height || 0,
  }));
  measurements.forEach(({item, height}) => {
    if (item && height) item.style.gridRowEnd = `span ${Math.ceil((height + rowGap) / (rowHeight + rowGap))}`;
  });
}

function resizeAllGridItems() {
  scheduleResize(gridItems.value);
}

function scheduleResize(items) {
  items.forEach((item) => item && resizeQueue.add(item));
  if (resizeFrame) return;
  resizeFrame = window.requestAnimationFrame(() => {
    resizeFrame = null;
    const pending = [...resizeQueue];
    resizeQueue.clear();
    resizeGridItems(pending);
  });
}

async function observeGridItems() {
  await nextTick();
  if (!resizeObserver) return;
  resizeObserver.disconnect();
  if (gridContainer.value) {
    containerWidth.value = gridContainer.value.clientWidth;
    resizeObserver.observe(gridContainer.value);
  }
  gridItems.value.forEach((item) => {
    const content = item?.firstElementChild;
    if (content) {
      contentOwners.set(content, item);
      resizeObserver.observe(content);
    }
  });
  resizeAllGridItems();
}

onMounted(() => {
  resizeObserver = new window.ResizeObserver((entries) => {
    const changedItems = [];
    entries.forEach((entry) => {
      if (entry.target === gridContainer.value) {
        const width = Math.round(entry.contentRect.width);
        if (width !== containerWidth.value) containerWidth.value = width;
        changedItems.push(...gridItems.value);
      } else {
        changedItems.push(contentOwners.get(entry.target));
      }
    });
    scheduleResize(changedItems);
  });
  observeGridItems();
});

watch(() => props.publications.map((publication) => [
  publication.id,
  publication.revision,
  publication.title,
  publication.content,
  publication.isCertified,
  publication.dueAt,
  publication.targets?.map((target) => target.workspace?.name).join(","),
].join(":")).join("|"), observeGridItems);
watch(() => props.completionRecords, observeGridItems, {deep: true});
watch(gridStyle, () => nextTick(resizeAllGridItems));

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
});

function formatDateTime(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function priorityColor(priority) {
  return {URGENT: "error", IMPORTANT: "warning", NORMAL: "primary", MINOR: "secondary"}[priority] || "primary";
}

function priorityLabel(priority) {
  return {URGENT: "紧急", IMPORTANT: "重要", NORMAL: "普通", MINOR: "次要"}[priority] || "普通";
}

function dueState(publication) {
  return assignmentDueState(publication.dueAt, new Date(props.currentTime));
}

function dueCardClass(publication) {
  const state = publication.type === "ASSIGNMENT" ? dueState(publication) : null;
  return state ? `publication-card--${state.key}` : "";
}

function isCompleted(publication) {
  return props.completionEnabled
    && isStudentHomeworkCompleted(publication, props.completionRecords);
}

function isUpdatedAfterCompletion(publication) {
  return props.completionEnabled
    && isStudentHomeworkUpdatedAfterCompletion(publication, props.completionRecords);
}

function completionLabel(publication) {
  return isCompleted(publication) ? "取消完成" : isUpdatedAfterCompletion(publication) ? "确认新版已完成" : "标记完成";
}

function showHeader(publication) {
  return !props.grouped || publication.title || (!props.sharedClass && targetNames(publication))
    || isCompleted(publication) || isUpdatedAfterCompletion(publication)
    || indicatorVisibility(publication).showState || (publication.priority || "NORMAL") !== "NORMAL";
}

function hasMetadata(publication) {
  return (props.settings.showSecondaryMetadata && (publicationSource(publication) || publication.publishAt))
    || (publication.type === "ASSIGNMENT" ? publication.dueAt : publication.expiresAt);
}

function publicationSource(publication) {
  if (publication.latestActorType === "CLASSROOM_SCREEN") {
    return publication.latestScreenBinding?.name || "班级大屏";
  }
  return publication.author?.name || (publication.latestActorType === "ACCOUNT" ? "教师" : "");
}

function targetNames(publication) {
  return publication.targets?.map((target) => target.workspace?.name).filter(Boolean).join("、") || "";
}
</script>

<style scoped>
.homework-feed-grid {
  display: grid;
  gap: 20px;
  grid-auto-flow: row;
  grid-auto-rows: 1px;
  align-items: start;
  grid-template-columns: var(--feed-columns, repeat(auto-fit, minmax(min(100%, 420px), 1fr)));
}

.publication-grid-item { min-width: 0; }
.student-long { grid-column: 1 / -1; }
.student-feed .publication-title,
.student-feed .publication-subtitle {
  padding: 12px 16px 0;
  white-space: normal;
  overflow-wrap: anywhere;
  opacity: 1;
}
.student-work-title { font-size: 1rem; line-height: 1.45; font-weight: 700; }
.student-feed .publication-body { padding: 10px 16px 12px; }
.student-feed .publication-content { line-height: 1.65; max-width: 52rem; }
.student-feed .publication-actions { margin-top: 6px; }
.student-feed .publication-actions .v-btn { min-height: 44px; }
.student-feed .publication-divider { margin: 10px 0; }
.student-correction {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  padding-inline-start: 10px;
  border-inline-start: 3px solid rgb(var(--v-theme-warning));
}

.publication-card {
  width: 100%;
  min-width: 0;
  border: 1px solid rgba(var(--v-border-color), calc(var(--v-border-opacity) * 0.8));
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08) !important;
  transition: border-color 160ms ease, box-shadow 160ms ease;
}

.publication-card:hover { box-shadow: 0 4px 12px rgba(0, 0, 0, 0.11) !important; }
.publication-focus-trigger { display: block; width: 100%; padding: 0; border: 0; color: inherit; background: transparent; text-align: start; font: inherit; cursor: zoom-in; }
.publication-focus-trigger:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); outline-offset: 4px; border-radius: 4px; }
.publication-card--overdue { border-left: 4px solid rgb(var(--v-theme-error)); }
.publication-card--today,
.publication-card--soon { border-left: 4px solid rgb(var(--v-theme-warning)); }
.publication-card--completed {
  border-color: rgba(var(--v-theme-success), 0.55);
  background-image: linear-gradient(rgba(var(--v-theme-success), 0.035), rgba(var(--v-theme-success), 0.035));
}
.publication-card--completed .publication-content { color: rgba(var(--v-theme-on-surface), 0.72); }
.publication-card--updated-after-completion { border-color: rgba(var(--v-theme-warning), 0.65); }
.publication-title { gap: 8px; padding: 20px 20px 8px; }
.publication-icon { margin-right: 2px; }
.target-name { font-size: 0.75em; font-weight: 400; }
.publication-subtitle { padding: 0 20px; font-size: 1rem; white-space: normal; }
.publication-body { padding: 14px 20px 20px; }
.publication-content { font-size: 1rem; line-height: 1.8; overflow-wrap: anywhere; white-space: pre-wrap; }
.publication-divider { margin: 16px 0; }
.publication-metadata { font-size: 0.75rem; gap: 8px; }
.publication-actions { gap: 8px; margin-top: 14px; }

.screen-feed {
  gap: 16px;
}

.screen-feed .publication-title {
  font-size: calc(1.05rem * var(--screen-font-scale));
  line-height: 1.35;
  padding: 12px 18px 4px;
}

.screen-feed .publication-subtitle {
  font-size: calc(0.82rem * var(--screen-font-scale));
  line-height: 1.45;
  padding: 0 18px;
}

.screen-feed .publication-body { padding: 12px 18px 18px; }
.screen-feed .publication-content { font-size: calc(1.1rem * var(--screen-font-scale)); line-height: 1.55; }
.screen-feed .publication-metadata { font-size: calc(0.85rem * var(--screen-font-scale)); }
.screen-feed .publication-metadata :deep(.v-chip) {
  font-size: clamp(0.875rem, calc(0.68rem * var(--screen-font-scale)), 1.25rem);
  min-height: 30px;
}
.screen-feed .publication-body {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 0 10px;
}
.screen-feed .publication-content,
.screen-feed :deep(.submission-details),
.screen-feed .preparation-details,
.screen-feed .publication-divider {
  flex: 1 0 100%;
}
.screen-feed :deep(.submission-details),
.screen-feed .preparation-details {
  min-width: 0;
  font-size: calc(1.1rem * var(--screen-font-scale));
  line-height: 1.55;
}
.screen-feed .publication-metadata {
  flex: 1 1 300px;
  min-width: 0;
}
.screen-feed .publication-actions {
  align-self: center;
  flex: 0 0 auto;
  margin-left: auto;
  margin-top: 0;
}
.screen-feed .publication-card--today,
.screen-feed .publication-card--soon {
  border-left-color: rgba(var(--v-border-color), calc(var(--v-border-opacity) * 0.8));
  border-left-width: 1px;
}
.screen-feed .publication-card {
  box-shadow: none !important;
}
.screen-feed .publication-card:hover { box-shadow: none !important; }

.screen-feed--compact { gap: 10px; }
.screen-feed--compact .publication-title { padding-top: 10px; }
.screen-feed--compact .publication-body { padding-top: 6px; }
.screen-feed--compact .publication-divider { margin: 8px 0; }
.screen-feed--compact .publication-actions { margin-top: 6px; }

@media (max-width: 700px) {
  .homework-feed-grid { grid-template-columns: 1fr !important; }
}

@media (hover: none), (prefers-reduced-motion: reduce) {
  .publication-card { transition: none; }
}
</style>
