<template>
  <v-card class="admin-navigation rounded-xl">
    <v-card-text class="pa-4">
      <div class="text-overline text-medium-emphasis mb-2">
        当前管理范围
      </div>
      <v-select
        :items="schoolOptions"
        item-title="title"
        item-value="value"
        label="学校"
        :model-value="schoolId"
        variant="outlined"
        @update:model-value="$emit('update:schoolId', $event)"
      />
      <v-select
        v-if="showTerm"
        :disabled="!schoolId"
        hide-details
        :items="termOptions"
        item-title="title"
        item-value="value"
        label="学期"
        :model-value="termId"
        variant="outlined"
        @update:model-value="$emit('update:termId', $event)"
      />
    </v-card-text>

    <v-divider
      v-if="groups.length || auditNavigationPilot"
      class="admin-navigation__desktop"
    />

    <v-list
      v-if="groups.length"
      class="admin-navigation__desktop pa-2"
      density="comfortable"
      nav
    >
      <template
        v-for="group in groups"
        :key="group.label"
      >
        <v-list-subheader>{{ group.label }}</v-list-subheader>
        <v-list-item
          v-for="item in group.items"
          :key="item.value"
          :active="modelValue === item.value"
          :prepend-icon="item.icon"
          rounded="lg"
          :title="item.title"
          @click="$emit('update:modelValue', item.value)"
        />
      </template>
    </v-list>
    <AdminAuditCompatibility
      v-if="auditNavigationPilot"
      :active="modelValue === 'audit'"
      class="admin-navigation__desktop mx-2 mb-2"
      @open-audit="$emit('update:modelValue', 'audit')"
    />
  </v-card>
</template>

<script setup>
import AdminAuditCompatibility from './AdminAuditCompatibility.vue';

defineProps({
  modelValue: {type: String, required: true},
  schoolId: {type: String, default: ""},
  termId: {type: String, default: ""},
  schoolOptions: {type: Array, default: () => []},
  termOptions: {type: Array, default: () => []},
  showTerm: {type: Boolean, default: true},
  groups: {type: Array, default: () => []},
  auditNavigationPilot: Boolean,
});
defineEmits(["update:modelValue", "update:schoolId", "update:termId"]);
</script>

<style scoped>
.admin-navigation {
  position: sticky;
  top: 82px;
}
@media (max-width: 959px) {
  .admin-navigation { position: static; }
  .admin-navigation__desktop { display: none; }
}
</style>
