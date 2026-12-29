<template>
  <v-alert
    v-if="message"
    class="mb-4"
    :type="error ? 'error' : 'warning'"
    variant="tonal"
  >
    {{ message }}
    <v-btn
      class="mt-1"
      variant="text"
      @click="$emit('retry')"
    >
      重新加载学校
    </v-btn>
  </v-alert>
</template>

<script setup>
defineProps({message: {type: String, default: ""}, error: Boolean});
defineEmits(["retry"]);
</script>
