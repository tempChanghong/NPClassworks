<template>
  <details
    class="audit-compatibility"
    :open="active"
  >
    <summary>网页版兼容</summary>
    <v-btn
      :aria-current="active ? 'page' : undefined"
      class="mt-2"
      color="primary"
      variant="text"
      prepend-icon="mdi-text-box-search-outline"
      @click="$emit('open-audit')"
    >
      审计记录（网页版）
    </v-btn>
  </details>
</template>

<script setup>
defineProps({active: Boolean});
defineEmits(['open-audit']);
</script>

<style scoped>
.audit-compatibility { padding: 6px 8px; }
.audit-compatibility summary { cursor: pointer; width: fit-content; }
</style>
