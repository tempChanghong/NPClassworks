<template>
  <section class="organized-homework-feed">
    <component
      :is="screenMode || compactControls ? 'details' : 'div'"
      v-if="showControls"
      :open="!screenMode && !compactControls"
      :class="{'screen-filter-disclosure': screenMode, 'student-filter-disclosure': compactControls}"
    >
      <summary
        v-if="screenMode || compactControls"
        ref="filterSummary"
      >
        筛选与排序 · {{ organized.visibleCount }} 项{{ hasFilters ? ' · 已启用筛选' : '' }}
        <span
          v-if="compactControls && completionStats.total"
          role="status"
          aria-atomic="true"
        >
          · 本机已完成 {{ completionStats.completed }}/{{ completionStats.total }}
          <span v-if="completionStats.updated"> · {{ completionStats.updated }} 项有更新</span>
        </span>
      </summary>
      <v-card
        class="feed-controls rounded-xl mb-4"
        variant="tonal"
      >
        <v-card-text class="d-flex align-center flex-wrap ga-2 py-3 px-4">
          <v-icon icon="mdi-filter-variant" />
          <span class="font-weight-bold mr-1">筛选作业</span>
          <v-select
            v-if="options.subjects.length > 1"
            v-model="subjectId"
            class="feed-control-select"
            clearable
            density="compact"
            hide-details
            :items="options.subjects"
            label="科目"
            variant="outlined"
          />
          <v-select
            v-if="options.workspaces.length > 1"
            v-model="workspaceId"
            class="feed-control-select feed-control-select--workspace"
            clearable
            density="compact"
            hide-details
            :items="options.workspaces"
            label="班级"
            variant="outlined"
          />
          <v-select
            v-model="sortMode"
            class="feed-control-select"
            density="compact"
            hide-details
            :items="sortOptions"
            label="排序"
            variant="outlined"
          />
          <v-spacer />
          <template v-if="completionEnabled && completionStats.total">
            <v-chip
              v-if="!compactControls"
              color="success"
              prepend-icon="mdi-check-circle-outline"
              size="small"
              title="此设备的完成标记"
              variant="tonal"
            >
              本机已完成 {{ completionStats.completed }}/{{ completionStats.total }}
            </v-chip>
            <v-chip
              v-if="!compactControls && completionStats.updated"
              color="warning"
              prepend-icon="mdi-update"
              size="small"
              variant="tonal"
            >
              {{ completionStats.updated }} 项完成后有更新
            </v-chip>
            <v-btn
              v-if="completionStats.completed"
              :prepend-icon="hideCompleted ? 'mdi-eye-outline' : 'mdi-eye-off-outline'"
              size="small"
              variant="text"
              @click="hideCompleted = !hideCompleted"
            >
              {{ hideCompleted ? "显示已完成" : "隐藏已完成" }}
            </v-btn>
          </template>
          <v-chip
            size="small"
            variant="tonal"
          >
            {{ organized.visibleCount }} 项
          </v-chip>
          <v-btn
            v-if="hasFilters"
            prepend-icon="mdi-filter-remove-outline"
            size="small"
            variant="text"
            @click="resetFilters"
          >
            清除
          </v-btn>
        </v-card-text>
      </v-card>
    </component>
    <v-alert
      v-if="completionPending"
      class="mb-3"
      type="warning"
      variant="tonal"
      density="compact"
    >
      完成标记暂时只保留在当前页面，下次标记或取消时会重试保存。
    </v-alert>

    <section
      v-if="page.notices.length"
      class="feed-section feed-notices mb-5"
    >
      <div class="feed-section-heading">
        <v-icon
          color="primary"
          icon="mdi-bullhorn-outline"
        />
        <span>通知</span>
        <v-chip
          size="x-small"
          variant="tonal"
        >
          {{ organized.notices.length }}
        </v-chip>
        <v-spacer />
        <v-btn
          v-if="screenMode"
          :aria-controls="noticeContentId"
          :aria-expanded="!noticesCollapsed"
          :prepend-icon="noticesCollapsed ? 'mdi-chevron-down' : 'mdi-chevron-up'"
          size="small"
          variant="text"
          @click="noticesCollapsed = !noticesCollapsed"
        >
          {{ noticesCollapsed ? "展开通知栏" : "折叠通知栏" }}
        </v-btn>
      </div>
      <p
        v-if="screenMode && noticesCollapsed"
        class="notice-collapsed-summary"
      >
        {{ organized.notices[0].title || organized.notices[0].content?.slice(0, 100) }}
      </p>
      <div
        v-show="!screenMode || !noticesCollapsed"
        :id="noticeContentId"
      >
        <HomeworkFeedGrid
          :can-edit="canEdit"
          :publications="page.notices"
          :screen-mode="screenMode"
          :settings="settings"
          :current-time="now"
          :completion-enabled="completionEnabled"
          :completion-records="completionRecords"
          @edit="$emit('edit', $event)"
          @history="$emit('history', $event)"
          @toggle-complete="toggleCompletion"
        />
      </div>
    </section>

    <section
      v-if="screenMode && screenAssignments.length"
      class="feed-section mb-5"
    >
      <div
        v-if="organized.notices.length"
        class="feed-section-heading"
      >
        <v-icon
          color="primary"
          icon="mdi-book-open-page-variant"
        />
        <span>作业</span>
        <v-chip
          size="x-small"
          variant="tonal"
        >
          {{ screenAssignments.length }}
        </v-chip>
      </div>
      <HomeworkFeedGrid
        :can-edit="canEdit"
        :publications="screenAssignments"
        :screen-mode="screenMode"
        :settings="settings"
        :current-time="now"
        :completion-enabled="completionEnabled"
        :completion-records="completionRecords"
        @edit="$emit('edit', $event)"
        @history="$emit('history', $event)"
        @focus="$emit('focus', $event)"
        @toggle-complete="toggleCompletion"
      />
    </section>

    <template v-else>
      <section
        v-for="group in page.assignmentGroups"
        :key="group.id"
        class="feed-section mb-5"
      >
        <div
          role="heading"
          aria-level="2"
          class="feed-section-heading"
        >
          <v-icon
            color="primary"
            icon="mdi-book-open-page-variant"
          />
          <span>{{ group.name }}</span>
          <span
            v-if="group.sharedClass"
            class="text-body-2 text-medium-emphasis"
          >{{ group.sharedClass }}</span>
          <v-chip
            size="x-small"
            variant="tonal"
          >
            {{ group.total }}
          </v-chip>
        </div>
        <HomeworkFeedGrid
          :can-edit="canEdit"
          :publications="group.publications"
          :grouped="compactControls"
          :shared-class="group.sharedClass"
          :screen-mode="screenMode"
          :settings="settings"
          :current-time="now"
          :completion-enabled="completionEnabled"
          :completion-records="completionRecords"
          @edit="$emit('edit', $event)"
          @history="$emit('history', $event)"
          @toggle-complete="toggleCompletion"
        />
      </section>
    </template>

    <v-alert
      v-if="pageError"
      variant="tonal"
      type="warning"
    >
      {{ pageError }}
      <v-btn
        variant="text"
        @click="retry++"
      >
        重试
      </v-btn>
      <v-btn
        variant="text"
        @click="$emit('refresh')"
      >
        刷新作业
      </v-btn>
    </v-alert>
    <v-progress-linear
      v-else-if="loadingPage"
      aria-label="正在加载作业"
      indeterminate
    />
    <div
      v-else-if="loadDetails && organized.visibleCount > limit"
      class="d-flex justify-center mb-5"
    >
      <v-btn
        variant="tonal"
        append-icon="mdi-chevron-down"
        @click="limit += STUDENT_PAGE_SIZE"
      >
        加载更多 · 已显示 {{ limit }}/{{ organized.visibleCount }}
      </v-btn>
    </div>

    <v-empty-state
      v-if="showEmptyState"
      class="rounded-xl"
      :headline="hideCompleted ? '已完成作业已隐藏' : '没有符合条件的作业'"
      :icon="hideCompleted ? 'mdi-check-circle-outline' : 'mdi-filter-off-outline'"
      :text="hideCompleted ? '已隐藏完成的作业，可随时重新显示' : '清除筛选条件可查看当前日期的全部内容'"
    >
      <template #actions>
        <v-btn
          v-if="hideCompleted"
          color="success"
          variant="tonal"
          @click="hideCompleted = false"
        >
          显示已完成
        </v-btn>
        <v-btn
          v-else
          color="primary"
          variant="tonal"
          @click="resetFilters"
        >
          清除筛选
        </v-btn>
      </template>
    </v-empty-state>
  </section>
</template>

<script setup>
import {computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch} from "vue";
import HomeworkFeedGrid from "@/components/v2/HomeworkFeedGrid.vue";
import {organizePublicationFeed, publicationFilterOptions} from "@/utils/publicationFeed";
import {STUDENT_PAGE_SIZE, studentPageItems} from "@/utils/studentFeedPage";
import {
  hasPendingCompletions,
  isStudentHomeworkCompleted,
  loadStudentHomeworkCompletions,
  setStudentHomeworkCompleted,
  studentHomeworkCompletionStats,
} from "@/utils/studentHomeworkCompletion";

const props = defineProps({
  publications: {type: Array, default: () => []},
  screenMode: Boolean,
  settings: {type: Object, default: () => ({showSecondaryMetadata: true})},
  canEdit: {type: Function, default: () => false},
  excludeUrgentNotices: Boolean,
  completionEnabled: Boolean,
  loadDetails: {type: Function, default: null},
  compactControls: Boolean,
});
defineEmits(["edit", "history", "focus", "refresh"]);

const subjectId = ref("");
const workspaceId = ref("");
const sortMode = ref("smart");
const noticesCollapsed = ref(false);
const noticeContentId = useId();
// Compare identities and revisions, not count/order: replacement notices and
// corrections must reopen the bar; ordinary refreshes and removals must not.
watch(() => props.publications.filter(item => item.type === "NOTICE")
  .map(item => `${item.id}:${item.revision}`), (keys, previous = []) => {
  if (!props.screenMode) return;
  const previousKeys = new Set(previous);
  if (keys.some(key => !previousKeys.has(key))) noticesCollapsed.value = false;
});
const completionRecords = ref(props.completionEnabled ? loadStudentHomeworkCompletions() : {});
const completionPending = ref(props.completionEnabled && hasPendingCompletions());
const filterSummary = ref(null);
const hideCompleted = ref(false);
const now = ref(new Date());
let minuteTimer;
const sortOptions = [
  {title: "智能排序", value: "smart"},
  {title: "截止时间", value: "due"},
  {title: "最新发布", value: "recent"},
];
const options = computed(() => publicationFilterOptions(props.publications));
const visiblePublications = computed(() => hideCompleted.value
  ? props.publications.filter((publication) => !isStudentHomeworkCompleted(publication, completionRecords.value))
  : props.publications);
const organized = computed(() => organizePublicationFeed(visiblePublications.value, {
  subjectId: subjectId.value,
  workspaceId: workspaceId.value,
  sortMode: sortMode.value,
  excludeUrgentNotices: props.excludeUrgentNotices,
}));
const screenAssignments = computed(() => organized.value.assignmentGroups
  .flatMap((group) => group.publications));
const limit = ref(STUDENT_PAGE_SIZE);
const bodies = ref(new Map());
const loadingPage = ref(false);
const pageError = ref("");
const retry = ref(0);
watch([subjectId, workspaceId, sortMode, hideCompleted], () => { limit.value = STUDENT_PAGE_SIZE; });
watch(() => props.publications, () => { bodies.value = new Map(); }, {flush: "sync"});
const selected = computed(() => props.loadDetails ? studentPageItems(organized.value, limit.value) : []);
watch([selected, retry], async ([items], _, onCleanup) => {
  const missing = items.filter(item => item.summaryOnly && !bodies.value.has(item.id));
  pageError.value = "";
  loadingPage.value = missing.length > 0;
  if (!missing.length) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const rows = await props.loadDetails(missing, controller.signal);
    if (!controller.signal.aborted) rows.forEach(row => bodies.value.set(row.id, row));
  } catch (error) {
    if (!controller.signal.aborted) pageError.value = error.response ? "加载作业失败，请重试" : error.message;
  } finally {
    if (!controller.signal.aborted) loadingPage.value = false;
  }
}, {immediate: true});
// Use every target in the subject, even when a filter or a page hides other classes.
const sharedClasses = computed(() => {
  const classes = new Map();
  if (!props.compactControls) return classes;
  for (const row of props.publications) {
    if (row.type !== "ASSIGNMENT" || !row.subjectId) continue;
    const target = row.targets?.length === 1 ? row.targets[0] : null;
    const workspace = target?.workspace;
    const id = target?.workspaceId || workspace?.id;
    const previous = classes.get(row.subjectId);
    if (!id || !workspace?.name || workspace.type !== "ADMIN_CLASS" ||
        (classes.has(row.subjectId) && (previous?.id !== id || previous.name !== workspace.name))) {
      classes.set(row.subjectId, null);
    } else classes.set(row.subjectId, {id, name: workspace.name});
  }
  return classes;
});
const page = computed(() => {
  const rows = new Map(selected.value.map(row => [row.id, row.summaryOnly ? bodies.value.get(row.id) : row]));
  const loaded = items => props.loadDetails ? items.map(item => rows.get(item.id)).filter(Boolean) : items;
  return {
    notices: loaded(organized.value.notices),
    assignmentGroups: organized.value.assignmentGroups.map(group => ({
      ...group,
      sharedClass: sharedClasses.value.get(group.id)?.name || "",
      total: group.publications.length,
      publications: loaded(group.publications),
    })).filter(group => group.publications.length),
  };
});
const completionStats = computed(() => studentHomeworkCompletionStats(props.publications, completionRecords.value));
const hasFilters = computed(() => Boolean(subjectId.value || workspaceId.value || sortMode.value !== "smart" || hideCompleted.value));
const showControls = computed(() => props.completionEnabled
  || hasFilters.value
  || options.value.subjects.length > 1
  || options.value.workspaces.length > 1);
const showEmptyState = computed(() => {
  if (organized.value.visibleCount) return false;
  if (hasFilters.value || !props.excludeUrgentNotices) return true;
  return props.publications.some((publication) => (
    publication.type !== "NOTICE" || publication.priority !== "URGENT"
  ));
});

watch(options, (value) => {
  if (subjectId.value && !value.subjects.some((item) => item.value === subjectId.value)) subjectId.value = "";
  if (workspaceId.value && !value.workspaces.some((item) => item.value === workspaceId.value)) workspaceId.value = "";
});

function scheduleMinuteTick() {
  window.clearTimeout(minuteTimer);
  if (document.hidden) return;
  const delay = 60_000 - (Date.now() % 60_000) + 20;
  minuteTimer = window.setTimeout(() => {
    now.value = new Date();
    scheduleMinuteTick();
  }, delay);
}

function handleVisibilityChange() {
  if (!document.hidden) now.value = new Date();
  scheduleMinuteTick();
}

onMounted(() => {
  document.addEventListener("visibilitychange", handleVisibilityChange);
  scheduleMinuteTick();
});

onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  window.clearTimeout(minuteTimer);
});

function resetFilters() {
  hideCompleted.value = false;
  subjectId.value = "";
  workspaceId.value = "";
  sortMode.value = "smart";
}

function toggleCompletion(publication) {
  if (!props.completionEnabled) return;
  const moveFocus = hideCompleted.value && props.compactControls;
  completionRecords.value = setStudentHomeworkCompleted(
    publication,
    !isStudentHomeworkCompleted(publication, completionRecords.value),
  );
  completionPending.value = hasPendingCompletions();
  if (moveFocus) nextTick(() => filterSummary.value?.focus());
}
</script>

<style scoped>
.screen-filter-disclosure { margin-bottom: 12px; }
.screen-filter-disclosure > summary { cursor: pointer; padding: 8px 12px; font-size: 1rem; color: rgba(var(--v-theme-on-surface), 0.8); }
.screen-filter-disclosure[open] > summary { margin-bottom: 8px; }
.student-filter-disclosure { margin-bottom: 4px; }
.student-filter-disclosure > summary {
  cursor: pointer;
  min-height: 44px;
  padding: 11px 12px;
  font-size: 0.875rem;
  color: rgba(var(--v-theme-on-surface), 0.88);
}
.student-filter-disclosure[open] > summary { margin-bottom: 8px; }
.notice-collapsed-summary { margin: 0 4px; white-space: pre-wrap; overflow-wrap: anywhere; }

.feed-controls {
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.feed-control-select { flex: 0 1 180px; min-width: 150px; }
.feed-control-select--workspace { flex-basis: 230px; }
.feed-section-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 1.1rem;
  font-weight: 700;
  margin: 0 4px 10px;
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
@media (max-width: 700px) {
  .feed-control-select,
  .feed-control-select--workspace { flex: 1 1 100%; }
}
</style>
