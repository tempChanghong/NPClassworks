<template>
  <div
    v-if="compact"
    class="board-date-navigator board-date-navigator--compact"
  >
    <div class="board-date-stepper">
      <v-btn
        icon="mdi-chevron-left"
        size="small"
        aria-label="前一天"
        title="前一天"
        variant="text"
        @click="changeBy(-1)"
      />
      <label class="board-date-input">
        <span
          class="board-date-title"
          aria-hidden="true"
        >{{ shortLabel }}</span>
        <input
          type="date"
          aria-label="选择日期"
          :value="safeDate"
          @click="openPicker"
          @change="selectDate"
        >
      </label>
      <v-btn
        icon="mdi-chevron-right"
        size="small"
        aria-label="后一天"
        title="后一天"
        variant="text"
        @click="changeBy(1)"
      />
    </div>
    <v-btn
      v-if="safeDate !== today"
      class="board-date-today"
      aria-label="回到今天"
      size="small"
      variant="text"
      @click="$emit('change', today)"
    >
      回今天
    </v-btn>
    <v-btn
      v-if="canCopyToToday && safeDate !== today"
      :loading="copying"
      variant="tonal"
      @click="$emit('copy-to-today')"
    >
      复制到今天
    </v-btn>
  </div>
  <v-card
    v-else
    class="board-date-navigator rounded-xl"
    variant="tonal"
  >
    <v-card-text class="d-flex align-center flex-wrap ga-2 py-3 px-4">
      <div class="board-date-stepper">
        <v-btn
          icon="mdi-chevron-left"
          size="small"
          title="前一天"
          variant="text"
          @click="changeBy(-1)"
        />
        <div class="board-date-title">
          <div class="font-weight-bold">
            {{ relativeLabel }}
          </div>
          <div class="text-caption text-medium-emphasis">
            {{ formattedDate }}
          </div>
        </div>
        <v-btn
          icon="mdi-chevron-right"
          size="small"
          title="后一天"
          variant="text"
          @click="changeBy(1)"
        />
      </div>
      <v-btn
        v-if="safeDate !== today"
        class="board-date-today"
        aria-label="回到今天"
        prepend-icon="mdi-calendar-today"
        size="small"
        variant="tonal"
        @click="$emit('change', today)"
      >
        <span class="board-date-today__long">回到今天</span>
        <span class="board-date-today__short">今天</span>
      </v-btn>
      <v-spacer />
      <v-text-field
        class="board-date-input"
        :class="{'board-date-input--wide': safeDate === today}"
        density="compact"
        hide-details
        label="选择日期"
        :model-value="safeDate"
        type="date"
        variant="outlined"
        @update:model-value="$emit('change', $event)"
      />
      <v-btn
        v-if="canCopyToToday && safeDate !== today"
        class="board-date-copy"
        :loading="copying"
        prepend-icon="mdi-content-copy"
        size="small"
        variant="tonal"
        @click="$emit('copy-to-today')"
      >
        复制到今天
      </v-btn>
    </v-card-text>
  </v-card>
</template>

<script setup>
import {computed} from "vue";
import {useCurrentBoardDate} from "@/composables/useCurrentBoardDate";
import {
  boardDateRelativeLabel,
  shiftBoardDate,
  todayBoardDate,
} from "@/utils/boardDate";

const props = defineProps({
  date: {type: String, default: todayBoardDate},
  compact: Boolean,
  canCopyToToday: Boolean,
  copying: Boolean,
});
const emit = defineEmits(["change", "copy-to-today"]);
const today = useCurrentBoardDate();
const safeDate = computed(() => props.date || today.value);
const relativeLabel = computed(() => boardDateRelativeLabel(safeDate.value, today.value));
const formattedDate = computed(() => new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long",
}).format(new Date(`${safeDate.value}T12:00:00`)));

const shortLabel = computed(() => {
  const [year, month, day] = safeDate.value.split("-");
  if (year !== today.value.slice(0, 4)) return formattedDate.value;
  return ["今天", "昨天", "明天"].includes(relativeLabel.value)
    ? `${relativeLabel.value} ${Number(month)}月${Number(day)}日`
    : relativeLabel.value;
});

function openPicker(event) {
  try {
    event.target.showPicker?.();
  } catch {
    event.target.focus();
  }
}

function selectDate(event) {
  if (event.target.value) emit("change", event.target.value);
  else event.target.value = safeDate.value;
}

function changeBy(days) {
  emit("change", shiftBoardDate(safeDate.value, days));
}
</script>

<style scoped>
.board-date-navigator {
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.board-date-stepper { align-items: center; display: flex; }
.board-date-title { min-width: 7.5rem; }
.board-date-input { max-width: 12rem; }
.board-date-today__short { display: none; }
.board-date-navigator--compact {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  border: 0;
  background: rgb(var(--v-theme-surface));
}
.board-date-navigator--compact .board-date-stepper {
  min-width: 0;
  flex: 1 1 auto;
  max-width: 17rem;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  background: rgba(var(--v-theme-primary), .07);
  border-radius: 14px;
}
.board-date-navigator--compact .board-date-input {
  display: grid;
  align-items: center;
  position: relative;
  min-height: 44px;
  padding-inline: 8px;
  min-width: 0;
}
.board-date-navigator--compact .board-date-title {
  min-width: 0;
  text-align: center;
  font-size: .875rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.board-date-input input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  min-width: 0;
  cursor: pointer;
  opacity: 0;
}
.board-date-input:focus-within { outline: 2px solid rgb(var(--v-theme-primary)); }
.board-date-input input:focus-visible {
  opacity: 1;
  background: rgb(var(--v-theme-surface));
  color: inherit;
  font-size: .8125rem;
}
.board-date-input input:focus-visible::-webkit-calendar-picker-indicator { display: none; }
</style>
