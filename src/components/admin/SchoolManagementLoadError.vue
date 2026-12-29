<template>
  <v-container class="py-8">
    <v-alert
      type="warning"
      variant="tonal"
      title="学校管理页面加载失败"
    >
      请检查网络后重试。重试会重新加载当前页面。
    </v-alert>
    <div class="d-flex flex-wrap ga-3 mt-4">
      <v-btn
        color="primary"
        prepend-icon="mdi-refresh"
        @click="reloadApplication()"
      >
        重试
      </v-btn>
      <v-btn
        to="/"
        replace
        variant="tonal"
        prepend-icon="mdi-arrow-left"
      >
        返回作业板
      </v-btn>
    </div>
  </v-container>
</template>

<script setup>
import {reloadApplication} from '@/utils/appRecovery';

// Avoid exposing the raw loader error as an HTML attribute.
defineProps({error: Error});
</script>
