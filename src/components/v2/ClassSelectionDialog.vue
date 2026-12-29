<template>
  <v-dialog
    :model-value="modelValue"
    max-width="760"
    :persistent="saving"
    scrollable
    @update:model-value="cancel"
  >
    <v-card class="rounded-xl">
      <v-card-title class="d-flex align-center px-4 py-2">
        <v-icon
          class="mr-3"
          color="primary"
          icon="mdi-school-outline"
        />
        选择我的班级
        <v-spacer />
        <v-btn
          v-if="store.selection.administrativeClassId"
          :disabled="saving"
          aria-label="取消选班"
          icon="mdi-close"
          variant="text"
          @click="cancel"
        />
      </v-card-title>

      <v-card-text class="px-4 py-3">
        <v-alert
          v-if="store.selectionNeedsConfirmation"
          class="mb-4"
          type="warning"
          variant="tonal"
        >
          学校分班配置发生变化，或旧选班信息不完整，请重新确认。
        </v-alert>

        <v-select
          v-model="schoolId"
          class="mb-4"
          hide-details="auto"
          :disabled="saving"
          :items="store.schools"
          item-title="name"
          item-value="id"
          label="学校"
          prepend-inner-icon="mdi-domain"
          variant="outlined"
          @update:model-value="handleSchoolChange"
        />

        <v-select
          v-model="administrativeClassId"
          class="mb-3"
          hide-details="auto"
          :disabled="!catalog || loadingOptions || saving"
          :items="catalog?.administrativeClasses || []"
          item-title="name"
          item-value="id"
          label="行政班"
          prepend-inner-icon="mdi-account-group"
          variant="outlined"
          @update:model-value="handleAdministrativeClassChange"
        />

        <v-progress-linear
          v-if="loadingOptions"
          class="mb-4"
          indeterminate
          rounded
        />

        <v-alert
          v-if="optionsError"
          class="mb-3"
          type="warning"
          variant="tonal"
        >
          {{ optionsError }}
          <v-btn
            variant="text"
            @click="loadOptions"
          >
            重新加载
          </v-btn>
        </v-alert>

        <template v-if="catalog && courseOptions">
          <p
            v-if="fixedSubjects.length"
            class="text-body-2 mb-3"
          >
            随行政班 · {{ fixedSubjects.map(item => item.subject.name).join("、") }}
          </p>
          <template v-if="streamedSubjects.length">
            <div class="text-subtitle-1 font-weight-bold mb-2">
              我的走班课程
            </div>
            <v-select
              v-for="item in streamedSubjects"
              :key="item.subject.id"
              v-model="courseDecisions[item.subject.id]"
              :disabled="saving"
              :error-messages="issueMessages(item.subject.id)"
              :items="decisionOptions(item)"
              :label="`${item.subject.name}（必须确认）`"
              item-title="title"
              item-value="value"
              prepend-inner-icon="mdi-swap-horizontal"
              variant="outlined"
            />
          </template>
        </template>

        <v-alert
          v-if="generalIssues.length"
          class="mt-4"
          type="warning"
          variant="tonal"
        >
          <div
            v-for="item in generalIssues"
            :key="`${item.code}-${item.subjectId || ''}`"
          >
            {{ item.message }}
          </div>
        </v-alert>

        <v-alert
          v-if="error"
          class="mt-4"
          type="error"
          variant="tonal"
        >
          {{ error }}
        </v-alert>
      </v-card-text>

      <v-card-actions class="selection-actions">
        <span
          role="status"
          class="text-caption"
        >{{ selectionHint }}</span>
        <v-btn
          :disabled="saving"
          variant="text"
          @click="cancel"
        >
          {{ store.selection.administrativeClassId ? "取消" : "返回选择身份" }}
        </v-btn>
        <v-btn
          :disabled="!canSave"
          :loading="saving"
          color="primary"
          size="default"
          variant="elevated"
          @click="commit"
        >
          保存并查看作业
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import {computed, onBeforeUnmount, reactive, ref, watch} from "vue";
import {classworksV2Api} from "@/utils/classworksV2Client";
import {useClassworksV2Store} from "@/stores/classworksV2";

const props = defineProps({modelValue: Boolean});
const emit = defineEmits(["update:modelValue", "back"]);

function cancel() {
  if (saving.value) return;
  if (store.selection.administrativeClassId) emit("update:modelValue", false);
  else emit("back");
}

const store = useClassworksV2Store();
const catalog = ref(null);
const courseOptions = ref(null);
const issues = ref([]);
let generation = 0;
onBeforeUnmount(() => { generation++; });
const schoolId = ref("");
const administrativeClassId = ref("");
const courseDecisions = reactive({});
const loadingOptions = ref(false);
const optionsError = ref("");
const saving = ref(false);
const error = ref("");

const fixedSubjects = computed(() =>
  (courseOptions.value?.subjects || []).filter((item) => item.followsAdministrativeClass),
);
const streamedSubjects = computed(() =>
  (courseOptions.value?.subjects || []).filter((item) => item.requiresCourseGroupSelection),
);
const generalIssues = computed(() => issues.value.filter((item) => !item.subjectId));
const missingSubject = computed(() => streamedSubjects.value.find(
  (item) => !decisionOptions(item).some(option => option.value === courseDecisions[item.subject.id]),
));

const selectionComplete = computed(() => !missingSubject.value);
const canSave = computed(() => Boolean(administrativeClassId.value && catalog.value && courseOptions.value &&
  selectionComplete.value && !saving.value && !loadingOptions.value && !optionsError.value));
const selectionHint = computed(() => {
  if (saving.value) return "正在保存选班…";
  if (loadingOptions.value) return "正在加载选项…";
  if (optionsError.value) return "请重新加载选项";
  if (!schoolId.value) return "请选择学校";
  if (!administrativeClassId.value) return "请选择行政班";
  if (!courseOptions.value) return "请重新选择班级";
  if (missingSubject.value) return "请确认走班课程 · " + missingSubject.value.subject.name;
  return "选择将保存在此设备上";
});

function decisionOptions(item) {
  const groups = (item.courseGroups || [])
    .filter(group => group.isActive !== false && group.isStudentSelectable !== false)
    .map((group) => ({title: group.name, value: group.id}));
  if (!item.isCompulsory) groups.push({title: "我不修读该科", value: "__NOT_TAKING__"});
  return groups;
}

// Realtime recovery of the active board may invalidate choices in the open draft.
watch(() => store.courseOptions, value => {
  if (props.modelValue && value?.administrativeClass?.id === administrativeClassId.value) {
    courseOptions.value = value;
  }
});
watch(courseOptions, () => {
  if (!props.modelValue || courseOptions.value?.administrativeClass?.id !== administrativeClassId.value) return;
  for (const subjectId of Object.keys(courseDecisions)) {
    const item = streamedSubjects.value.find(subject => subject.subject.id === subjectId);
    if (!item || !decisionOptions(item).some(option => option.value === courseDecisions[subjectId])) {
      delete courseDecisions[subjectId];
    }
  }
});

function issueMessages(subjectId) {
  return issues.value
    .filter((item) => item.subjectId === subjectId && item.severity === "ERROR")
    .map((item) => item.message);
}

watch(() => props.modelValue, open => {
  generation++;
  saving.value = false;
  loadingOptions.value = false;
  optionsError.value = "";
  error.value = "";
  if (!open) return;
  schoolId.value = store.selection.schoolId || (store.schools.length === 1 ? store.schools[0].id : "");
  administrativeClassId.value = store.selection.administrativeClassId || "";
  Object.keys(courseDecisions).forEach(key => delete courseDecisions[key]);
  Object.assign(courseDecisions, store.selection.courseGroupIds || {});
  for (const subjectId of store.selection.declinedSubjectIds || []) courseDecisions[subjectId] = "__NOT_TAKING__";
  issues.value = [...store.selectionIssues];
  catalog.value = store.term?.schoolId === schoolId.value && store.administrativeClasses.length ? {
    schoolId: schoolId.value, term: store.term, grades: store.grades,
    administrativeClasses: store.administrativeClasses, subjects: store.studentSubjects,
  } : null;
  courseOptions.value = store.courseOptions?.administrativeClass?.id === administrativeClassId.value ? store.courseOptions : null;
  void loadOptions();
}, {immediate: true, flush: "sync"});

async function loadOptions() {
  const version = ++generation;
  loadingOptions.value = true;
  optionsError.value = "";
  try {
    if (!store.schools.length) {
      const schools = await classworksV2Api.schools();
      if (version !== generation) return;
      if (!schools.length) {
        optionsError.value = "暂时没有可选学校。";
        return;
      }
      store.schools = schools;
    }
    if (!store.schools.some(item => item.id === schoolId.value)) {
      schoolId.value = store.schools.length === 1 ? store.schools[0].id : "";
      catalog.value = null;
      resetClass();
    }
    if (schoolId.value && !catalog.value) {
      const result = await store.fetchSchoolCatalog(schoolId.value);
      if (version !== generation) return;
      if (!result.administrativeClasses.length) {
        optionsError.value = "这所学校暂时没有可选行政班。";
        return;
      }
      catalog.value = result;
    }
    if (administrativeClassId.value && !catalog.value?.administrativeClasses.some(item => item.id === administrativeClassId.value)) {
      resetClass();
    }
    if (administrativeClassId.value && !courseOptions.value) {
      const result = await classworksV2Api.courseOptions(administrativeClassId.value);
      if (version !== generation) return;
      courseOptions.value = result;
    }
  } catch (caught) {
    if (version === generation) optionsError.value = caught.response?.data?.message || caught.message || "加载班级选项失败";
  } finally {
    if (version === generation) loadingOptions.value = false;
  }
}

function handleSchoolChange(value) {
  schoolId.value = value;
  catalog.value = null;
  resetClass();
  return loadOptions();
}

function resetClass() {
  administrativeClassId.value = "";
  error.value = "";
  issues.value = [];
  courseOptions.value = null;
  Object.keys(courseDecisions).forEach(key => delete courseDecisions[key]);
}

function handleAdministrativeClassChange(value) {
  resetClass();
  administrativeClassId.value = value;
  return loadOptions();
}

async function commit() {
  if (!canSave.value) return;
  const version = generation;
  const isCurrent = () => version === generation && props.modelValue;
  saving.value = true;
  error.value = "";
  try {
    await store.commitStudentSelection({
      schoolId: schoolId.value,
      administrativeClassId: administrativeClassId.value,
      courseGroupIds: Object.fromEntries(Object.entries(courseDecisions)
        .filter(([, value]) => value && value !== "__NOT_TAKING__")),
      declinedSubjectIds: Object.entries(courseDecisions)
        .filter(([, value]) => value === "__NOT_TAKING__")
        .map(([subjectId]) => subjectId),
    }, {catalog: catalog.value, courseOptions: courseOptions.value, isCurrent,
      onInvalid: (nextIssues, options) => { issues.value = nextIssues; courseOptions.value = options; },
    });
  } catch (caught) {
    if (isCurrent()) error.value = caught.response?.data?.message || caught.message || "保存选择失败";
  } finally {
    if (isCurrent()) saving.value = false;
  }
}

</script>

<style scoped>
.selection-actions {
  flex-wrap: wrap;
  gap: 4px;
  justify-content: space-between;
  padding: 8px 12px;
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.selection-actions span[role] { flex: 1 0 100%; overflow-wrap: anywhere; }
.selection-actions .v-btn { min-height: 44px; margin: 0; padding-inline: 6px; }
</style>
