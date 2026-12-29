<template>
  <v-card
    class="teacher-publication-manager rounded-xl"
    variant="flat"
  >
    <v-card-title class="d-flex align-center flex-wrap ga-2 pa-5 pb-3">
      <v-icon
        color="primary"
        icon="mdi-text-box-multiple-outline"
      />
      发布管理
      <v-chip
        size="small"
        variant="tonal"
      >
        {{ resultCount }} / {{ stats.all }}
      </v-chip>
      <v-spacer />
      <v-btn
        v-if="trashEnabled"
        prepend-icon="mdi-delete-restore"
        variant="tonal"
        @click="$emit('trash')"
      >
        作业回收站
      </v-btn>
      <v-btn
        prepend-icon="mdi-content-copy"
        variant="tonal"
        @click="reuseOpen = true"
      >
        复用历史作业
      </v-btn>
      <v-btn
        icon="mdi-information-outline"
        title="查看统一状态说明"
        variant="text"
        @click="statusLegendDialog = true"
      />
      <v-btn
        :loading="loading"
        icon="mdi-refresh"
        title="刷新发布记录"
        variant="text"
        @click="$emit('refresh')"
      />
    </v-card-title>

    <v-card-text class="px-5 pb-3">
      <div class="publication-state-filters d-flex flex-wrap ga-2 mb-4">
        <v-chip
          v-for="item in primaryStates"
          :key="item.value || 'all'"
          :color="stateFilter === item.value ? item.color : undefined"
          :prepend-icon="item.icon"
          :variant="stateFilter === item.value ? 'flat' : 'tonal'"
          @click="stateFilter = stateFilter === item.value ? '' : item.value"
        >
          {{ item.title }} {{ stats[item.value || 'all'] }}
        </v-chip>
      </div>
      <details class="manager-more-states mb-3">
        <summary>
          更多状态
          <span v-if="secondaryStates.some((item) => item.value === stateFilter)">
            · {{ secondaryStates.find((item) => item.value === stateFilter)?.title }}
          </span>
        </summary>
        <div class="d-flex flex-wrap ga-2 pt-3">
          <v-chip
            v-for="item in secondaryStates"
            :key="item.value"
            :color="stateFilter === item.value ? item.color : undefined"
            :prepend-icon="item.icon"
            :variant="stateFilter === item.value ? 'flat' : 'tonal'"
            @click="stateFilter = stateFilter === item.value ? '' : item.value"
          >
            {{ item.title }} {{ stats[item.value] }}
          </v-chip>
        </div>
      </details>

      <v-text-field
        ref="search"
        v-model="query"
        clearable
        density="compact"
        hide-details
        label="搜索标题、正文、科目或班级"
        prepend-inner-icon="mdi-magnify"
        variant="outlined"
      />
      <details class="manager-advanced-filters mt-3">
        <summary>
          按类型、科目、班级或日期筛选
          <span v-if="advancedFilterCount">· 已选 {{ advancedFilterCount }} 项</span>
        </summary>
        <v-row
          class="mt-2"
          dense
        >
          <v-col cols="6">
            <v-select
              v-model="typeFilter"
              clearable
              density="compact"
              hide-details
              :items="typeOptions"
              label="类型"
              variant="outlined"
            />
          </v-col>
          <v-col cols="6">
            <v-select
              v-model="subjectFilter"
              clearable
              density="compact"
              hide-details
              :items="options.subjects"
              label="科目"
              variant="outlined"
            />
          </v-col>
          <v-col cols="12">
            <v-select
              v-model="workspaceFilter"
              clearable
              density="compact"
              hide-details
              :items="options.workspaces"
              label="行政班或走班教学班"
              variant="outlined"
            />
          </v-col>
          <v-col cols="12">
            <v-text-field
              v-model="boardDateFilter"
              clearable
              density="compact"
              hide-details
              label="作业板日期"
              type="date"
              variant="outlined"
            />
          </v-col>
        </v-row>
      </details>
      <div
        v-if="hasFilters"
        class="d-flex justify-end mt-2"
      >
        <v-btn
          prepend-icon="mdi-filter-remove-outline"
          size="small"
          variant="text"
          @click="resetFilters"
        >
          清除筛选
        </v-btn>
      </div>
    </v-card-text>

    <v-divider />
    <v-list
      v-if="active && pageItems.length"
      ref="list"
      class="publication-list"
      lines="three"
      @scroll.passive="rememberPosition"
    >
      <template
        v-for="{publication, state} in pageItems"
        :key="publication.id"
      >
        <v-list-item
          class="publication-list-item py-3"
          :data-record-id="publication.id"
        >
          <template #prepend>
            <v-avatar
              :color="state.color"
              variant="tonal"
            >
              <v-icon :icon="publication.type === 'NOTICE' ? 'mdi-bullhorn-outline' : 'mdi-book-outline'" />
            </v-avatar>
          </template>

          <v-list-item-title
            class="font-weight-bold text-wrap"
            tabindex="-1"
          >
            {{ publication.title || publication.content || "未命名草稿" }}
          </v-list-item-title>
          <v-list-item-subtitle class="publication-list-subtitle mt-1">
            <div class="d-flex align-center flex-wrap ga-1 mb-1">
              <v-chip
                :color="state.color"
                size="x-small"
                variant="tonal"
              >
                {{ state.label }}
              </v-chip>
              <v-chip
                size="x-small"
                variant="tonal"
              >
                {{ publication.subject?.name || "通知" }}
              </v-chip>
              <v-chip
                v-if="publication.type === 'ASSIGNMENT' && publication.boardDate"
                prepend-icon="mdi-calendar-outline"
                size="x-small"
                variant="tonal"
              >
                {{ String(publication.boardDate).slice(0, 10) }}
              </v-chip>
              <v-chip
                v-if="nativeNoticeLengthIssue(publication)"
                color="warning"
                size="x-small"
                variant="tonal"
              >
                {{ publication.status === "DRAFT" ? "发布到 NPEduTools 大屏前需缩短" : "NPEduTools 大屏未投递" }}
              </v-chip>
            </div>
            <div>{{ targetNames(publication) }}</div>
            <div>版本 {{ publication.revision }} · 更新于 {{ formatDateTime(publication.updatedAt) }}</div>
          </v-list-item-subtitle>

          <template #append>
            <div class="d-flex align-center">
              <v-btn
                icon="mdi-content-copy"
                size="small"
                :title="publication.type === 'ASSIGNMENT' ? '复制到今天为草稿' : '复制为草稿'"
                variant="text"
                @click="$emit('clone', publication)"
              />
              <v-menu>
                <template #activator="{props: menuProps}">
                  <v-btn
                    v-bind="menuProps"
                    icon="mdi-dots-vertical"
                    aria-label="发布操作"
                    size="small"
                    variant="text"
                  />
                </template>
                <v-list>
                  <v-list-item
                    v-if="state.key === 'pending'"
                    class="text-success"
                    prepend-icon="mdi-check-decagram-outline"
                    title="教师确认当前版本"
                    @click="$emit('certify', publication)"
                  />
                  <v-list-item
                    prepend-icon="mdi-history"
                    title="版本历史与恢复"
                    @click="$emit('history', publication)"
                  />
                  <v-list-item
                    v-if="publication.type === 'NOTICE' && publication.status === 'PUBLISHED'"
                    prepend-icon="mdi-monitor-eye"
                    title="查看大屏送达状态"
                    @click="$emit('delivery', publication)"
                  />
                  <v-list-item
                    v-if="publication.status !== 'WITHDRAWN'"
                    prepend-icon="mdi-pencil-outline"
                    title="编辑"
                    @click="$emit('edit', publication)"
                  />
                  <v-list-item
                    v-if="trashEnabled && publication.type === 'ASSIGNMENT' && publication.status === 'PUBLISHED' && Date.parse(publication.publishAt) <= now"
                    class="text-error"
                    prepend-icon="mdi-trash-can-outline"
                    title="删除作业"
                    @click="$emit('trash', publication)"
                  />
                  <v-list-item
                    v-if="publication.status !== 'WITHDRAWN'"
                    class="text-error"
                    prepend-icon="mdi-undo-variant"
                    title="撤回"
                    @click="$emit('withdraw', publication)"
                  />
                </v-list>
              </v-menu>
            </div>
          </template>
        </v-list-item>
        <v-divider />
      </template>
    </v-list>

    <v-progress-linear
      v-else-if="active && (loading || (awaitingFilters && !readError))"
      indeterminate
    />
    <v-empty-state
      v-else-if="active && !readError"
      :headline="hasFilters ? '没有符合条件的发布' : '还没有发布记录'"
      icon="mdi-text-box-search-outline"
      :text="hasFilters ? '清除部分筛选条件后再试' : '切换到新建发布，创建第一项作业或通知'"
    >
      <template
        v-if="hasFilters"
        #actions
      >
        <v-btn
          color="primary"
          variant="tonal"
          @click="resetFilters"
        >
          清除筛选
        </v-btn>
      </template>
    </v-empty-state>
    <nav
      v-if="active && pageCount > 1 && !awaitingFilters"
      class="publication-pager d-flex align-center justify-center py-2"
      aria-label="发布记录分页"
    >
      <v-btn
        aria-label="第一页"
        :disabled="page === 1"
        icon="mdi-page-first"
        variant="text"
        @click="goToPage(1)"
      />
      <v-btn
        aria-label="上一页"
        :disabled="page === 1"
        icon="mdi-chevron-left"
        variant="text"
        @click="goToPage(page - 1)"
      />
      <span
        class="px-2 text-body-2"
        aria-live="polite"
      >{{ page }} / {{ pageCount }}</span>
      <v-btn
        aria-label="下一页"
        :disabled="page === pageCount"
        icon="mdi-chevron-right"
        variant="text"
        @click="goToPage(page + 1)"
      />
      <v-btn
        aria-label="最后一页"
        :disabled="page === pageCount"
        icon="mdi-page-last"
        variant="text"
        @click="goToPage(pageCount)"
      />
    </nav>
    <v-dialog
      v-model="statusLegendDialog"
      max-width="620"
    >
      <v-card class="rounded-xl">
        <v-card-title class="pa-5 pb-2">
          发布与同步状态说明
        </v-card-title>
        <v-card-text class="px-5">
          <v-list lines="two">
            <v-list-item
              v-for="item in statusTable"
              :key="item.key"
              :prepend-icon="item.icon"
              :subtitle="item.description"
              :title="item.label"
            >
              <template #append>
                <v-chip
                  :color="item.color"
                  size="small"
                  variant="tonal"
                >
                  {{ item.label }}
                </v-chip>
              </template>
            </v-list-item>
          </v-list>
        </v-card-text>
        <v-card-actions class="px-5 pb-5">
          <v-spacer />
          <v-btn @click="statusLegendDialog = false">
            关闭
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
    <TeacherHomeworkReuse
      v-if="reuseOpen"
      @close="reuseOpen = false"
    />
  </v-card>
</template>

<script setup>
import {computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch} from "vue";
import {nativeNoticeLengthIssue} from "@/utils/nativeNoticeDelivery";
import {teacherPageSize as pageSize} from "@/utils/completeTeacherCollection";
import {
  filterTeacherPublications,
  nextTeacherPublicationChange,
  teacherPublicationFilterOptions,
  teacherPublicationState,
  teacherPublicationStats,
} from "@/utils/teacherPublications";
import {PUBLICATION_STATUS, PUBLICATION_STATUS_TABLE} from "@/utils/publicationStatus";

const props = defineProps({
  active: {type: Boolean, default: true},
  trashEnabled: Boolean,
  publications: {type: Array, default: () => []},
  history: {type: Object, default: null},
  loadPage: {type: Function, required: true},
  loading: Boolean,
  readError: Boolean,
});
defineEmits(["trash", "refresh", "certify", "history", "edit", "clone", "withdraw", "delivery"]);

const seed = props.history?.filters || {};
const query = ref(seed.query || "");
const reuseOpen = ref(false);
const TeacherHomeworkReuse = defineAsyncComponent(() => import("@/components/v2/TeacherHomeworkReuse.vue"));
const now = ref(Date.now());
const records = computed(() => props.active ? props.publications : []);
let timer;
let searchTimer;
let reconciledDeadline;
function syncClock() {
  clearTimeout(timer);
  if (!props.active) return;
  now.value = Date.now();
  if (document.visibilityState === "hidden") return;
  const remote = Date.parse(props.history?.nextChangeAt);
  if (remote <= now.value && reconciledDeadline !== remote) {
    reconciledDeadline = remote;
    void props.loadPage({force: true, initial: true});
  }
  const local = nextTeacherPublicationChange(records.value, now.value);
  const next = remote > now.value ? Math.min(local ?? Infinity, remote) : local;
  if (next !== null) timer = setTimeout(syncClock, Math.min(next - now.value, 2_147_483_647));
}
watch([records, () => props.history], syncClock);
onMounted(() => {
  syncClock();
  document.addEventListener("visibilitychange", syncClock);
  window.addEventListener("pageshow", syncClock);
  window.addEventListener("focus", syncClock);
});
onUnmounted(() => {
  clearTimeout(timer);
  clearTimeout(searchTimer);
  document.removeEventListener("visibilitychange", syncClock);
  window.removeEventListener("pageshow", syncClock);
  window.removeEventListener("focus", syncClock);
});
const stateFilter = ref(seed.state || "");
const typeFilter = ref(seed.type || "");
const subjectFilter = ref(seed.subjectId || "");
const workspaceFilter = ref(seed.workspaceId || "");
const boardDateFilter = ref(seed.boardDate || "");
const statusLegendDialog = ref(false);
const statusTable = PUBLICATION_STATUS_TABLE;
const typeOptions = [
  {title: "作业", value: "ASSIGNMENT"},
  {title: "通知", value: "NOTICE"},
];
const stateOptions = [
  {title: "全部", value: "", color: "primary", icon: "mdi-format-list-bulleted"},
  ...[
    PUBLICATION_STATUS.PENDING_CERTIFICATION,
    PUBLICATION_STATUS.PUBLISHED,
    PUBLICATION_STATUS.DRAFT,
    PUBLICATION_STATUS.SCHEDULED,
    PUBLICATION_STATUS.EXPIRED,
    PUBLICATION_STATUS.WITHDRAWN,
  ].map((item) => ({title: item.label, value: item.key, color: item.color, icon: item.icon})),
];
const primaryStates = stateOptions.slice(0, 4);
const secondaryStates = stateOptions.slice(4);
const advancedFilterCount = computed(() => [
  typeFilter.value, subjectFilter.value, workspaceFilter.value, boardDateFilter.value,
].filter(Boolean).length);

const stats = computed(() => props.history?.stats ?? teacherPublicationStats(records.value, {now: now.value}));
const options = computed(() => props.history?.options ?? teacherPublicationFilterOptions(records.value));
const filters = computed(() => Object.fromEntries(Object.entries({
  query: query.value?.trim(),
  state: stateFilter.value,
  type: typeFilter.value,
  subjectId: subjectFilter.value,
  workspaceId: workspaceFilter.value,
  boardDate: boardDateFilter.value,
}).filter(([, value]) => value)));
const awaitingFilters = computed(() => props.history && JSON.stringify(filters.value) !== JSON.stringify(props.history.filters));
const filteredPublications = computed(() => props.history
  ? (awaitingFilters.value ? [] : records.value)
  : filterTeacherPublications(records.value, {...filters.value, now: now.value}));
const resultCount = computed(() => props.history?.total ?? filteredPublications.value.length);
const hasFilters = computed(() => Boolean(
  query.value || stateFilter.value || typeFilter.value || subjectFilter.value
  || workspaceFilter.value || boardDateFilter.value,
));

watch(options, (value) => {
  if (!props.active) return;
  if (subjectFilter.value && !value.subjects.some((item) => item.value === subjectFilter.value)) {
    subjectFilter.value = "";
  }
  if (workspaceFilter.value && !value.workspaces.some((item) => item.value === workspaceFilter.value)) {
    workspaceFilter.value = "";
  }
});

// Keep the form, filters and expanded sections mounted. Only the current
// record page has row components, including after many page changes.
const list = ref(null);
const search = ref(null);
const page = ref(1);
const pageCount = computed(() => Math.max(1, Math.ceil(resultCount.value / pageSize)));
const pageItems = computed(() => (props.history ? filteredPublications.value :
  filteredPublications.value.slice((page.value - 1) * pageSize, page.value * pageSize))
  .map(publication => ({publication, state: teacherPublicationState(publication, {now: now.value})})));

let position = null;
function rememberPosition() {
  const el = list.value?.$el;
  if (!el?.clientHeight) return;
  if (!el.scrollTop) { position = null; return; }
  const top = el.getBoundingClientRect().top;
  const anchor = Array.from(el.querySelectorAll("[data-record-id]")).find(row => row.getBoundingClientRect().bottom > top);
  position = anchor && {id: anchor.dataset.recordId, offset: anchor.getBoundingClientRect().top - top, scroll: el.scrollTop};
}

watch(() => props.active, active => {
  if (!active) rememberPosition();
});

function resetPosition() {
  position = null;
  if (list.value) list.value.$el.scrollTop = 0;
}
watch(filters, (current, previous) => {
  page.value = 1;
  resetPosition();
  clearTimeout(searchTimer);
  if (!props.history) return;
  const load = () => props.loadPage({filters: current, initial: true});
  if (current.query !== previous.query) searchTimer = setTimeout(load, 220);
  else void load();
});
watch(() => props.history, (history, previous) => {
  if (!previous && history && awaitingFilters.value) void props.loadPage({filters: filters.value, initial: true});
  if (history) page.value = 1 + Math.floor(history.skip / pageSize);
}, {immediate: true});
watch(filteredPublications, (items) => {
  if (!props.active || props.history) return;
  const index = position ? items.findIndex(item => item.id === position.id) : -1;
  if (index >= 0) page.value = Math.floor(index / pageSize) + 1;
  else {
    position = null;
    if (page.value > pageCount.value) {
      page.value = pageCount.value;
      resetPosition();
    }
  }
});
watch(pageItems, async () => {
  if (!props.active || !position) return;
  // The parent column's v-show runs after the row patch. Wait until it is
  // measurable before restoring the anchor, otherwise scrollTop clamps to 0.
  await nextTick();
  const el = list.value?.$el;
  if (!el || !el.clientHeight || !position) return;
  const anchor = Array.from(el.querySelectorAll("[data-record-id]")).find(row => row.dataset.recordId === position.id);
  el.scrollTop = anchor
    ? el.scrollTop + anchor.getBoundingClientRect().top - el.getBoundingClientRect().top - position.offset
    : position.scroll;
}, {flush: "post"});

async function goToPage(value) {
  if (!props.active || awaitingFilters.value || props.loading) return;
  resetPosition();
  const target = Math.max(1, Math.min(pageCount.value, value));
  if (props.history) {
    await props.loadPage({filters: filters.value, skip: (target - 1) * pageSize,
      cursor: target === page.value + 1 ? props.history.nextCursor : undefined, initial: true});
    if (awaitingFilters.value || page.value !== target) return;
  } else page.value = target;
  await nextTick();
  if (!props.active) return;
  const first = list.value?.$el.querySelector("[data-record-id]");
  if (!first) return search.value?.focus();
  first.scrollIntoView({block: "nearest"});
  first?.querySelector(".v-list-item-title")?.focus({preventScroll: true});
}

function targetNames(publication) {
  return publication.targets?.map((target) => target.workspace?.name).filter(Boolean).join("、") || "无发布目标";
}

const dateTime = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});
function formatDateTime(value) {
  return value ? dateTime.format(new Date(value)) : "未知时间";
}

function resetFilters() {
  query.value = "";
  stateFilter.value = "";
  typeFilter.value = "";
  subjectFilter.value = "";
  workspaceFilter.value = "";
  boardDateFilter.value = "";
}
</script>

<style scoped>
.teacher-publication-manager { overflow: hidden; }
.publication-list { max-height: 780px; overflow-y: auto; overflow-anchor: none; }
.publication-pager { flex-wrap: wrap; font-variant-numeric: tabular-nums; }
.publication-list-item { min-width: 0; }
.publication-list-subtitle { -webkit-line-clamp: unset; white-space: normal; }
.manager-more-states > summary,
.manager-advanced-filters > summary { cursor: pointer; font-size: 0.875rem; }
</style>
