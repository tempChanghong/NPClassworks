<template>
  <v-alert
    v-if="!editable"
    class="mb-4"
    type="info"
    variant="tonal"
  >
    当前学校服务未提供配置版本，请先升级 KV 并重新打开此页。
  </v-alert>
  <v-alert
    v-if="review"
    class="mb-4"
    type="warning"
    variant="tonal"
  >
    <p>这一分区已被修改。服务器当前配置如下，页面仍保留你的草稿。</p>
    <ol
      v-if="review[section].length"
      class="pl-5 my-2"
    >
      <li
        v-for="(row, index) in review[section]"
        :key="index"
      >
        {{ describe(row) }}
      </li>
    </ol>
    <p
      v-else
      class="my-2"
    >
      当前快捷词已关闭。
    </p>
    <v-btn
      variant="text"
      :disabled="busy"
      @click="manager.reviewHomeworkSettings(section)"
    >
      已核对，继续编辑我的草稿
    </v-btn>
  </v-alert>
  <v-alert
    v-if="pending"
    class="mb-4"
    type="warning"
    variant="tonal"
  >
    <p>上次保存结果待核对。</p>
    <v-btn
      variant="text"
      :disabled="busy"
      @click="manager.checkHomeworkSettings()"
    >
      核对原请求
    </v-btn>
    <v-btn
      v-if="canRetry"
      variant="text"
      :disabled="busy"
      @click="manager.checkHomeworkSettings(true)"
    >
      重试原请求
    </v-btn>
  </v-alert>
</template>

<script setup>
import {computed} from "vue";

const props = defineProps({manager: {type: Object, required: true}, section: {type: String, required: true}});
const {
  homeworkSettingsEditable: editable, homeworkSettingsReviews: reviews, homeworkSettingsPending: pending,
  homeworkSettingsCanRetry: canRetry, homeworkSettingsBusy: busy, homeworkQuickInputSubjects: subjects,
} = props.manager;
const review = computed(() => reviews.value[props.section]);

function describe(row) {
  if (props.section === "quickDeadlines") {
    const key = props.manager.quickDeadlineDateValue(row);
    const date = props.manager.quickDeadlineDayOptions.find(option => option.value === key)?.title;
    return `${row.label} · ${date ?? "日期待核对"} ${row.time}`;
  }
  const scope = row.subjectIds.map(id => subjects.value.find(subject => subject.id === id)?.name ?? `失效学科 ${id}`);
  return `${row.group || "常用"} · ${row.label} · ${row.insertMode === "NEW_LINE" ? "换行" : row.text} · ${scope.join("、") || "全科"}`;
}
</script>
