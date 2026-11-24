<template>
  <v-footer
    app
    color="surface-variant"
    :elevation="4"
    role="region"
    aria-label="撤销提示"
  >
    <div class="w-100">
      <div class="d-flex align-center ga-3">
        <v-icon icon="mdi-backup-restore" />
        <div class="flex-grow-1 undo-notice-text">
          <div
            class="undo-notice-message"
            role="status"
            tabindex="0"
          >
            {{ message }}
          </div>
          <div class="text-caption text-medium-emphasis">
            {{ busy ? "正在撤销…" : `${remainingSeconds} 秒内可撤销` }}
          </div>
        </div>
        <v-btn
          color="primary"
          :loading="busy"
          variant="tonal"
          @click="$emit('undo')"
        >
          撤销
        </v-btn>
        <v-btn
          :disabled="busy"
          icon="mdi-close"
          size="small"
          title="关闭"
          variant="text"
          @click="$emit('dismiss')"
        />
      </div>
      <v-progress-linear
        class="mt-2"
        color="primary"
        :model-value="Math.min(100, remainingSeconds * 10)"
        :indeterminate="busy"
        rounded
      />
    </div>
  </v-footer>
</template>

<script setup>
defineProps({
  message: {type: String, required: true},
  busy: Boolean,
  remainingSeconds: {type: Number, default: 0},
});
defineEmits(["undo", "dismiss"]);
</script>

<style scoped>
.undo-notice-text { min-width: 0; }
.undo-notice-message {
  max-block-size: min(25dvh, 10rem);
  overflow: auto;
  overflow-wrap: anywhere;
}
</style>
