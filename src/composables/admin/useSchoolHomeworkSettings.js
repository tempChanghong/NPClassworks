import {computed, ref, watch} from "vue";
import {classworksV2Api, describeApiError} from "@/utils/classworksV2Client";
import {randomRequestId} from "@/utils/randomRequestId";
import {
  DEFAULT_HOMEWORK_QUICK_DEADLINES,
  sanitizeHomeworkQuickDeadlines,
} from "@/utils/homeworkQuickDeadlines";
import {
  DEFAULT_HOMEWORK_QUICK_INPUTS,
  sanitizeHomeworkQuickInputs,
} from "@/utils/homeworkQuickInputs";

// Both panels share one page-owned instance, including the saved snapshot.
export function useSchoolHomeworkSettings({selectedSchoolId, errorMessage, successMessage}) {
  const loading = ref(false);
  const saving = ref(false);
  const loadedSchoolId = ref("");
  let requestVersion = 0;
  const reviews = ref({});
  const pending = ref(null);
  const canRetry = ref(false);
  const versions = ref(null);
  const homeworkSettingsBusy = computed(() => loading.value || saving.value);
  const homeworkSettingsReady = computed(() => Boolean(selectedSchoolId.value)
    && loadedSchoolId.value === selectedSchoolId.value && !loading.value);
  const homeworkQuickDeadlines = ref(DEFAULT_HOMEWORK_QUICK_DEADLINES.map((item) => ({...item})));
  const homeworkQuickInputs = ref(DEFAULT_HOMEWORK_QUICK_INPUTS.map((item) => ({...item, subjectIds: []})));
  const homeworkQuickInputSubjects = ref([]);
  const homeworkSettingsSnapshot = ref("");
  const sections = {quickInputs: homeworkQuickInputs, quickDeadlines: homeworkQuickDeadlines};
  const format = {quickInputs: sanitizeHomeworkQuickInputs, quickDeadlines: sanitizeHomeworkQuickDeadlines};
  const sectionName = {quickInputs: "快捷词", quickDeadlines: "截止时间"};
  const rowKeys = {
    quickInputs: ["label", "text", "group", "subjectIds", "insertMode"],
    quickDeadlines: ["label", "time", "dayOffset", "dateRule", "weekday"],
  };
  const rowsByKey = (rows, section) => rows.map(row => Object.fromEntries(rowKeys[section].map(key => [key, row[key]])));
  const same = (a, b, section) => JSON.stringify(rowsByKey(a, section)) === JSON.stringify(rowsByKey(b, section));
  const snapshot = input => JSON.stringify({quickDeadlines: rowsByKey(input.quickDeadlines, "quickDeadlines"),
    quickInputs: rowsByKey(input.quickInputs, "quickInputs")});
  const copy = value => JSON.parse(JSON.stringify(value));
  const editable = computed(() => homeworkSettingsReady.value && !!versions.value);
  let baseline = {};
  function clearSchoolSettings() {
    requestVersion++;
    loadedSchoolId.value = "";
    homeworkSettingsSnapshot.value = "";
    homeworkQuickDeadlines.value = [];
    homeworkQuickInputs.value = [];
    homeworkQuickInputSubjects.value = [];
    baseline = {};
    versions.value = null;
    reviews.value = {};
    pending.value = null;
    canRetry.value = false;
    loading.value = false;
    saving.value = false;
  }
  watch(selectedSchoolId, clearSchoolSettings, {flush: "sync"});

  function clearIfAccessLost(error) {
    const response = error?.response;
    if (response?.status !== 401 && !(response?.status === 403 && response.data?.code === "SCHOOL_ADMIN_REQUIRED")) return false;
    clearSchoolSettings();
    successMessage.value = "";
    errorMessage.value = describeApiError(error, "请重新核对当前学校的管理权限。");
    return true;
  }
  const quickDeadlineDayOptions = [
    ...Array.from({length: 15}, (_, dayOffset) => ({
    title: dayOffset === 0 ? "当天" : dayOffset === 1 ? "明天" : dayOffset === 2 ? "后天" : `${dayOffset}天后`,
      value: `relative:${dayOffset}`,
    })),
    ...[1, 2, 3, 4, 5, 6, 0].map((weekday) => ({
      title: `下${["周日", "周一", "周二", "周三", "周四", "周五", "周六"][weekday]}`,
      value: `next-weekday:${weekday}`,
    })),
  ];
  const quickInputModeOptions = [
    {title: "插入文字", value: "INLINE"},
    {title: "换行", value: "NEW_LINE"},
  ];

  function homeworkSettingsValue() {
    return snapshot({
      quickDeadlines: homeworkQuickDeadlines.value,
      quickInputs: homeworkQuickInputs.value,
    });
  }

  function hasHomeworkSettingChanges(section) {
    return saving.value || pending.value?.section === section ||
      Boolean(baseline[section] && !same(sections[section].value, baseline[section], section));
  }

  function applyRead(settings, submitted = null, confirmed = null) {
    const previous = baseline;
    const current = {};
    const nextVersions = {...versions.value};
    const nextReviews = {...reviews.value};
    const versioned = settings?.versions && Object.keys(sections).every(section => Number.isInteger(settings.versions[section]));
    for (const [section, draft] of Object.entries(sections)) {
      const fresh = format[section](settings[section]);
      const sent = submitted?.[section];
      if (sent && !same(draft.value, sent, section)) {
        // Later keystrokes were made against this user's confirmed save. A newer
        // server version needs review before that draft can be written again.
        current[section] = format[section](confirmed[section]);
        nextVersions[section] = confirmed.versions[section];
        if (settings.versions[section] !== nextVersions[section]) nextReviews[section] = settings;
        else delete nextReviews[section];
      } else if (!sent && previous[section] && !same(draft.value, previous[section], section)) {
        current[section] = previous[section];
        if (versioned && nextVersions[section] !== settings.versions[section]) nextReviews[section] = settings;
      } else {
        current[section] = fresh;
        draft.value = copy(fresh);
        nextVersions[section] = settings.versions?.[section];
        delete nextReviews[section];
      }
    }
    baseline = current;
    versions.value = versioned ? nextVersions : null;
    reviews.value = nextReviews;
    homeworkSettingsSnapshot.value = snapshot(baseline);
  }

  async function loadSchoolHomeworkSettings(force = false) {
    // Both panels share the in-flight read as well as the draft. A school change clears this scope synchronously.
    if (homeworkSettingsBusy.value || homeworkSettingsReady.value && force !== true) return;
    const schoolId = selectedSchoolId.value;
    const version = ++requestVersion;
    const current = () => version === requestVersion && schoolId === selectedSchoolId.value;
    saving.value = false;
    if (!schoolId) {
      homeworkQuickInputSubjects.value = [];
      resetHomeworkQuickDeadlines();
      resetHomeworkQuickInputs();
      homeworkSettingsSnapshot.value = homeworkSettingsValue();
      loading.value = false;
      return;
    }
    loading.value = true;
    errorMessage.value = "";
    try {
      const settings = await classworksV2Api.schoolHomeworkSettings(schoolId);
      if (!current()) return;
      const subjects = settings.subjects ?? await classworksV2Api.subjects(schoolId);
      if (!current()) return;
      if (loadedSchoolId.value !== schoolId) baseline = {};
      applyRead(settings);
      homeworkQuickInputSubjects.value = subjects;
      loadedSchoolId.value = schoolId;
    } catch (error) {
      if (current() && !clearIfAccessLost(error)) errorMessage.value = describeApiError(error, "加载作业快捷时间失败");
    } finally {
      if (current()) loading.value = false;
    }
  }

  function addHomeworkQuickDeadline() {
    if (homeworkQuickDeadlines.value.length >= 8) return;
    homeworkQuickDeadlines.value.push({label: "新时间", dayOffset: 1, time: "17:30"});
  }

  function quickDeadlineDateValue(preset) {
    return preset.dateRule === "next-weekday"
      ? `next-weekday:${preset.weekday}`
      : `relative:${preset.dayOffset}`;
  }

  function updateQuickDeadlineDateRule(preset, value) {
    const [rule, rawValue] = String(value).split(":");
    if (rule === "next-weekday") {
      preset.dateRule = "next-weekday";
      preset.weekday = Number(rawValue);
      delete preset.dayOffset;
      return;
    }
    delete preset.dateRule;
    delete preset.weekday;
    preset.dayOffset = Number(rawValue);
  }

  function resetHomeworkQuickDeadlines() {
    homeworkQuickDeadlines.value = DEFAULT_HOMEWORK_QUICK_DEADLINES.map((item) => ({...item}));
  }

  function addHomeworkQuickInput() {
    if (homeworkQuickInputs.value.length >= 64) return;
    homeworkQuickInputs.value.push({label: "新词", text: "", group: "常用", subjectIds: [], insertMode: "INLINE"});
  }

  function resetHomeworkQuickInputs() {
    homeworkQuickInputs.value = DEFAULT_HOMEWORK_QUICK_INPUTS.map((item) => ({...item, subjectIds: []}));
  }

  async function saveSchoolHomeworkSettings(section) {
    if (homeworkSettingsBusy.value || !homeworkSettingsReady.value || pending.value) return;
    if (!versions.value) {
      errorMessage.value = "当前学校服务未提供配置版本，请先升级 KV 并重新打开此页。";
      return;
    }
    if (!Object.hasOwn(sections, section) || reviews.value[section]) return;
    if (same(sections[section].value, baseline[section], section)) {
      successMessage.value = `${sectionName[section]}暂无需要保存的修改。`;
      return;
    }
    const valid = homeworkQuickDeadlines.value.length >= 1 && homeworkQuickDeadlines.value.length <= 8 &&
      homeworkQuickDeadlines.value.every((preset) => (
        preset.label.trim() && preset.label.trim().length <= 16 &&
        (preset.dateRule === "next-weekday"
          ? Number.isInteger(preset.weekday) && preset.weekday >= 0 && preset.weekday <= 6
          : Number.isInteger(preset.dayOffset) && preset.dayOffset >= 0 && preset.dayOffset <= 14) &&
        /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(preset.time)
      ));
    if (section === "quickDeadlines" && !valid) {
      errorMessage.value = "请填写1至8个有效快捷时间，名称不超过16字，并选择有效的相对日期或下周星期。";
      return;
    }
    const quickInputsValid = homeworkQuickInputs.value.length <= 64 && homeworkQuickInputs.value.every((item) => (
      item.label?.trim() && item.label.trim().length <= 16 &&
      String(item.text || "").trim().length <= 120 && String(item.group || "").trim().length <= 16 &&
      ["INLINE", "NEW_LINE"].includes(item.insertMode) &&
      (item.insertMode === "NEW_LINE" || String(item.text || "").trim()) &&
      Array.isArray(item.subjectIds)
    ));
    if (section === "quickInputs" && !quickInputsValid) {
      errorMessage.value = "请检查快捷词：按钮名必填且不超过16字，普通快捷词必须填写插入内容。";
      return;
    }
    const data = copy(sections[section].value);
    const requestId = randomRequestId();
    const body = {requestId, expectedVersions: {[section]: versions.value[section]}, [section]: data};
    await submit(section, body, true);
  }

  async function submit(section, body, write) {
    if (homeworkSettingsBusy.value) return;
    saving.value = true;
    canRetry.value = false;
    errorMessage.value = successMessage.value = "";
    const schoolId = selectedSchoolId.value;
    const version = ++requestVersion;
    const current = () => version === requestVersion && schoolId === selectedSchoolId.value;
    try {
      if (write) {
        try {
          const receipt = await classworksV2Api.updateSchoolHomeworkSettings(schoolId, body);
          if (current()) accept(receipt, receipt.settings);
          return;
        } catch (error) {
          if (!current() || clearIfAccessLost(error)) return;
          const status = error?.response?.status;
          if (status && status !== 408 && status !== 429 && status < 500) {
            pending.value = null;
            const details = error.response?.data?.details;
            if (error.response?.data?.code === "HOMEWORK_SETTINGS_CONFLICT" && details?.current?.schoolId === schoolId) {
              applyRead(details.current);
              homeworkQuickInputSubjects.value = details.current.subjects ?? homeworkQuickInputSubjects.value;
            }
            errorMessage.value = describeApiError(error, "保存作业录入设置失败");
            return;
          }
        }
      }
      pending.value = {section, body};
      let receipt;
      try { receipt = await classworksV2Api.schoolHomeworkSettingsReceipt(schoolId, body.requestId); }
      catch (error) {
        if (error?.response?.data?.code !== "HOMEWORK_SETTINGS_RECEIPT_NOT_FOUND") throw error;
      }
      if (!current()) return;
      const latest = await classworksV2Api.schoolHomeworkSettings(schoolId);
      if (!current()) return;
      if (receipt) accept(receipt, latest);
      else {
        applyRead(latest);
        canRetry.value = true;
        errorMessage.value = "尚未找到本次保存的回执。当前配置以学校服务为准，可继续核对或重试原请求。";
      }
    } catch (error) {
      if (current() && !clearIfAccessLost(error)) errorMessage.value = pending.value ? "保存结果仍待核对。请恢复连接后核对原请求。"
        : describeApiError(error, "保存作业录入设置失败");
    } finally {
      if (current()) saving.value = false;
    }

    function accept(receipt, latest) {
      if (receipt?.requestId !== body.requestId || receipt.settings?.schoolId !== schoolId || latest?.schoolId !== schoolId ||
          !Number.isInteger(receipt.settings.versions?.[section]) || !Number.isInteger(latest.versions?.[section]))
        throw new Error("学校服务未返回对应的保存回执");
      const unchanged = same(sections[section].value, body[section], section);
      applyRead(latest, body, receipt.settings);
      homeworkQuickInputSubjects.value = latest.subjects ?? homeworkQuickInputSubjects.value;
      pending.value = null;
      const changedSinceReceipt = latest.versions?.[section] !== receipt.settings.versions?.[section];
      successMessage.value = changedSinceReceipt && !unchanged ? "已找到本次保存回执。服务器此后又有修改，后来输入的草稿已保留，请先核对。"
        : changedSinceReceipt ? "已按原请求找到保存回执，界面已读取此后更新的服务器配置。"
        : unchanged ? `${sectionName[section]}已保存；教师端和大屏刷新后生效。`
          : "本次提交已保存；之后输入的修改仍未保存，请再次保存。";
    }
  }

  function reviewHomeworkSettings(section) {
    const reviewed = reviews.value[section];
    if (!reviewed || !versions.value || homeworkSettingsBusy.value) return;
    baseline = {...baseline, [section]: format[section](reviewed[section])};
    versions.value = {...versions.value, [section]: reviewed.versions[section]};
    const remaining = {...reviews.value};
    delete remaining[section];
    reviews.value = remaining;
    homeworkSettingsSnapshot.value = snapshot(baseline);
    errorMessage.value = "";
  }

  function checkHomeworkSettings(retry = false) {
    const job = pending.value;
    if (job && (!retry || canRetry.value)) return submit(job.section, job.body, retry);
  }


  return {
    homeworkSettingsBusy,
    homeworkSettingsReady,
    homeworkQuickDeadlines,
    homeworkQuickInputs,
    homeworkQuickInputSubjects,
    homeworkSettingsSnapshot,
    homeworkSettingsEditable: editable,
    homeworkSettingsReviews: reviews,
    homeworkSettingsPending: pending,
    homeworkSettingsCanRetry: canRetry,
    quickDeadlineDayOptions,
    quickInputModeOptions,
    homeworkSettingsValue,
    hasHomeworkSettingChanges,
    loadSchoolHomeworkSettings,
    addHomeworkQuickDeadline,
    quickDeadlineDateValue,
    updateQuickDeadlineDateRule,
    resetHomeworkQuickDeadlines,
    addHomeworkQuickInput,
    resetHomeworkQuickInputs,
    saveSchoolHomeworkSettings,
    reviewHomeworkSettings,
    checkHomeworkSettings,
  };
}
