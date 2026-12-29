<template>
  <section class="oobe-shell">
    <div class="oobe-heading text-center">
      <img
        src="@/assets/logo.svg"
        alt="NPClassworks 标志"
        width="76"
        height="76"
      >
      <h1>欢迎使用 NPClassworks</h1>
      <p>请选择这台设备的使用方式。</p>
    </div>

    <slot />

    <div class="oobe-role-grid">
      <button
        class="oobe-role-card"
        type="button"
        @click="$emit('select', 'student')"
      >
        <v-avatar
          color="primary"
          size="58"
          variant="tonal"
        >
          <v-icon
            icon="mdi-book-open-page-variant-outline"
            size="32"
          />
        </v-avatar>
        <span class="oobe-role-card__title">学生看作业</span>
        <span class="oobe-role-card__description">选班即可查看，无需登录</span>
        <span class="oobe-role-card__action"><v-icon icon="mdi-arrow-right" /></span>
      </button>

      <button
        class="oobe-role-card"
        type="button"
        @click="$emit('select', 'teacher')"
      >
        <v-avatar
          color="success"
          size="58"
          variant="tonal"
        >
          <v-icon
            icon="mdi-account-tie-outline"
            size="32"
          />
        </v-avatar>
        <span class="oobe-role-card__title">教师工作台</span>
        <span class="oobe-role-card__description">登录后布置和管理作业</span>
        <span class="oobe-role-card__action"><v-icon icon="mdi-arrow-right" /></span>
      </button>
    </div>

    <div class="text-caption text-medium-emphasis text-center mt-3">
      <v-btn
        variant="text"
        size="small"
        @click="$emit('admin')"
      >
        学校管理员
      </v-btn>
    </div>
  </section>
</template>

<script setup>
defineEmits(["select", "admin"]);
</script>

<style scoped>
.oobe-shell {
  margin: clamp(20px, 5vh, 64px) auto;
  max-width: 850px;
}
.oobe-heading { margin-bottom: 32px; }
.oobe-heading h1 {
  font-size: clamp(2rem, 3vw, 3rem);
  line-height: 1.15;
  margin: 18px 0 10px;
}
.oobe-heading p {
  color: rgba(var(--v-theme-on-surface), 0.68);
  font-size: 1.1rem;
}
.oobe-role-grid {
  display: grid;
  gap: 18px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.oobe-role-card {
  align-items: flex-start;
  background: rgb(var(--v-theme-surface));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 22px;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
  display: flex;
  flex-direction: column;
  min-height: 180px;
  padding: 26px;
  text-align: left;
  transition: border-color 160ms ease, box-shadow 160ms ease, transform 160ms ease;
}
.oobe-role-card:hover,
.oobe-role-card:focus-visible {
  border-color: rgb(var(--v-theme-primary));
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.14);
  outline: none;
  transform: translateY(-3px);
}
.oobe-role-card__title { font-size: 1.35rem; font-weight: 800; margin-top: 18px; }
.oobe-role-card__description {
  color: rgba(var(--v-theme-on-surface), 0.68);
  flex: 1;
  line-height: 1.6;
  margin-top: 8px;
}
.oobe-role-card__action {
  align-items: center;
  color: rgb(var(--v-theme-primary));
  display: inline-flex;
  font-weight: 700;
  gap: 5px;
  margin-top: 18px;
}
@media (max-width: 760px), (max-height: 620px) {
  .oobe-shell { margin: 8px auto; }
  .oobe-heading { margin-bottom: 18px; }
  .oobe-heading img { width: 48px; height: 48px; }
  .oobe-heading h1 { font-size: 1.35rem; margin: 8px 0; }
  .oobe-heading p { font-size: .95rem; }
  .oobe-role-grid { gap: 12px; }
  .oobe-role-card {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 10px;
    padding: 14px 10px;
    min-height: 0;
  }
  .oobe-role-card .v-avatar { grid-row: 1 / 3; }
  .oobe-role-card__title { font-size: 1.1rem; margin: 0; }
  .oobe-role-card__description { font-size: .8125rem; margin-top: 3px; }
  .oobe-role-card__action { grid-area: 1 / 3 / 3 / 4; margin: 0; }
}
@media (max-width: 640px) {
  .oobe-role-grid { grid-template-columns: 1fr; }
}
</style>
