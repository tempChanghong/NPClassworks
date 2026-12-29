<template>
  <v-dialog
    :model-value="modelValue"
    max-width="680"
    scrollable
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <v-card class="delivery-dialog rounded-xl">
      <v-card-title class="d-flex align-center px-4 py-2">
        <v-icon
          class="mr-3"
          color="primary"
          icon="mdi-monitor-eye"
        />
        大屏送达状态
        <v-spacer />
        <v-btn
          aria-label="关闭送达状态"
          icon="mdi-close"
          variant="text"
          @click="$emit('update:modelValue', false)"
        />
      </v-card-title>
      <v-card-text class="px-4 pt-2">
        <div class="delivery-summary mb-3">
          <p
            :id="titleId"
            ref="titleText"
            class="text-body-2 text-medium-emphasis"
            :class="{'delivery-truncated': !expanded}"
          >
            {{ noticeTitle }}
          </p>
          <v-btn
            v-if="truncated || expanded"
            :aria-controls="titleId"
            :aria-expanded="expanded"
            variant="text"
            @click="expanded = !expanded"
          >
            {{ expanded ? '收起' : '展开' }}
          </v-btn>
        </div>
        <v-progress-linear
          v-if="loading"
          indeterminate
          rounded
        />
        <v-alert
          v-else-if="error"
          ref="loadError"
          tabindex="-1"
          type="error"
          variant="tonal"
        >
          {{ error }}
        </v-alert>
        <v-list v-else-if="result?.screens?.length">
          <v-list-item
            v-for="item in result.screens"
            :key="item.binding.id"
            :prepend-icon="deliveryState(item).icon"
          >
            <v-list-item-title class="text-wrap">
              {{ item.binding.administrativeClass?.name || item.binding.name }}
            </v-list-item-title>
            <v-list-item-subtitle class="text-wrap">
              {{ deliveryState(item).label }}
              <template v-if="deliveryTime(item)">
                · {{ formatDateTime(deliveryTime(item)) }}
              </template>
            </v-list-item-subtitle>
            <template #append>
              <v-chip
                :color="deliveryState(item).color"
                size="small"
                variant="tonal"
              >
                {{ onlineLabel(item.binding.lastUsedAt) }}
              </v-chip>
            </template>
          </v-list-item>
        </v-list>
        <v-empty-state
          v-else
          headline="没有目标班级大屏"
          icon="mdi-monitor-off"
          text="目标行政班尚未绑定大屏，或通知只发给了没有来源行政班的教学空间。"
        />
        <template v-if="!loading && !error && (nativeNoticeLimit || nativeDevices.length)">
          <v-divider class="my-4" />
          <h3 class="text-subtitle-1">
            NPEduTools 通知回执
          </h3>
          <p class="text-caption text-medium-emphasis">
            与历史网页回执分别记录。展示或手动关闭不代表人员已读。
          </p>
          <v-alert
            v-if="nativeNoticeLimit"
            class="mt-2"
            type="warning"
            variant="tonal"
          >
            当前版本超出长度上限，未投递到 NPEduTools 大屏。缩短通知后可再次发布。
          </v-alert>
          <v-list v-if="nativeDevices.length">
            <v-list-item
              v-for="device in nativeDevices"
              :key="device.deviceId"
            >
              <v-list-item-title class="text-wrap">
                {{ device.className }} · {{ device.name }}
              </v-list-item-title>
              <v-list-item-subtitle class="text-wrap">
                接收：{{ device.receivedAt ? formatDateTime(device.receivedAt) : '未回执' }} ·
                展示：{{ device.displayedAt ? formatDateTime(device.displayedAt) : '未回执' }} ·
                手动关闭：{{ device.dismissedAt ? formatDateTime(device.dismissedAt) : '未回执' }}
              </v-list-item-subtitle>
            </v-list-item>
          </v-list>
        </template>
      </v-card-text>
      <v-card-actions class="px-4 py-2">
        <v-spacer />
        <v-btn
          variant="text"
          @click="$emit('update:modelValue', false)"
        >
          关闭
        </v-btn>
        <v-btn
          :title="error ? '重试加载送达状态' : undefined"
          :loading="loading"
          :disabled="loading"
          prepend-icon="mdi-refresh"
          variant="tonal"
          @click="load"
        >
          刷新
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import {computed, nextTick, onUnmounted, ref, useId, watch} from "vue";
import {classworksV2Api, describeApiError} from "@/utils/classworksV2Client";
import {nativeNoticeLengthIssue} from "@/utils/nativeNoticeDelivery";

const props = defineProps({
  modelValue: Boolean,
  publication: {type: Object, default: null},
});
defineEmits(["update:modelValue"]);
const loading = ref(false);
const error = ref("");
const result = ref(null);
const titleId = useId();
const titleText = ref(null);
const loadError = ref(null);
const expanded = ref(false);
const truncated = ref(false);
const noticeTitle = computed(() => props.publication?.title || props.publication?.content || "通知");
watch([titleText, noticeTitle, expanded], ([text], _, onCleanup) => {
  if (!text || expanded.value) return;
  const observer = new window.ResizeObserver(() => {
    truncated.value = text.scrollHeight > text.clientHeight + 1;
  });
  observer.observe(text);
  onCleanup(() => observer.disconnect());
}, {flush: "post"});
const nativeNoticeLimit = computed(() => {
  const reply = result.value;
  return nativeNoticeLengthIssue(reply) ??
    ((!reply?.revision || reply.revision === props.publication?.revision) ? nativeNoticeLengthIssue(props.publication) : null);
});
const nativeDevices = computed(() => {
  const devices = result.value?.npepDevices || [];
  return nativeNoticeLimit.value ? devices.filter(device => device.receivedAt || device.displayedAt || device.dismissedAt) : devices;
});
let requestVersion = 0;

onUnmounted(() => { requestVersion += 1; });

watch([() => props.modelValue, () => props.publication?.id], ([open]) => {
  requestVersion += 1;
  loading.value = false;
  result.value = null;
  expanded.value = false;
  truncated.value = false;
  error.value = "";
  if (open) void load();
}, {immediate: true, flush: "sync"});

async function load() {
  const publicationId = props.publication?.id;
  if (!props.modelValue || !publicationId || loading.value) return;
  const version = ++requestVersion;
  const isCurrent = () => version === requestVersion && props.modelValue && props.publication?.id === publicationId;
  loading.value = true;
  error.value = "";
  try {
    const response = await classworksV2Api.notificationScreenDeliveries(publicationId);
    if (isCurrent()) result.value = response;
  } catch (caught) {
    if (!isCurrent()) return;
    error.value = describeApiError(caught, "加载大屏送达状态失败");
    expanded.value = false;
    nextTick(() => {
      if (isCurrent()) loadError.value?.$el?.focus();
    });
  } finally {
    if (isCurrent()) loading.value = false;
  }
}

function deliveryState(item) {
  if (item.delivery?.revision === result.value?.revision && item.delivery?.acknowledgedAt) {
    return {label: "当前版本已由大屏确认", icon: "mdi-check-decagram", color: "success"};
  }
  if (item.delivery?.revision === result.value?.revision && item.delivery?.displayedAt) {
    return {label: "当前版本已展示，等待大屏确认收到", icon: "mdi-eye-check", color: "info"};
  }
  if (item.delivery?.revision === result.value?.revision) {
    return {label: "当前版本已收到", icon: "mdi-check", color: "info"};
  }
  if (item.delivery) return {label: "只收到过较早版本", icon: "mdi-history", color: "warning"};
  return {label: "尚未收到当前通知", icon: "mdi-clock-outline", color: "grey"};
}

function deliveryTime(item) {
  return item.delivery?.acknowledgedAt || item.delivery?.displayedAt || item.delivery?.receivedAt;
}

function onlineLabel(value) {
  if (!value) return "从未在线";
  return Date.now() - new Date(value).getTime() < 10 * 60 * 1000 ? "最近在线" : "当前可能离线";
}

function formatDateTime(value) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}
</script>

<style scoped>
.delivery-dialog .v-btn { min-height: 44px; }
.delivery-summary { display: flex; align-items: flex-start; gap: 4px; }
.delivery-summary p { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.delivery-truncated {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.delivery-dialog :deep(.v-list-item-subtitle) {
  display: block;
  overflow-wrap: anywhere;
}
</style>
