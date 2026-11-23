<template>
  <v-card
    class="rounded-xl"
    variant="outlined"
  >
    <div class="handoff">
      <section>
        <h2>{{ resuming ? '继续开通学校' : '开通学校' }}</h2>
        <p>{{ resuming ? '解压后打开 NPEduConsole.App.exe，选择「首次配置学校服务器」，核对已保存的学校后继续办理。' : '在办公室的 Windows 电脑上解压管理端，打开 NPEduConsole.App.exe，然后选择「首次配置学校服务器」。' }}</p>
        <v-btn
          color="primary"
          prepend-icon="mdi-download"
          :loading="busy"
          @click="download"
        >
          获取 Windows 管理端
        </v-btn>
        <div class="package-meta">
          Windows x64 · {{ release.version }} · {{ size }} MiB
        </div>
        <details>
          <summary>文件校验信息</summary>
          <div class="package-meta">
            {{ release.fileName }} · {{ release.sizeBytes.toLocaleString() }} 字节
          </div>
          <code>SHA-256 {{ release.sha256 }}</code>
        </details>
      </section>
      <section class="address-panel">
        <h3>在管理端填写</h3>
        <p v-if="addresses.separate">
          填写学校网页地址，再勾选「使用独立 KV 地址」。
        </p>
        <p v-else>
          网页和 KV 共用这个地址，填一次即可。
        </p>
        <div
          v-for="row in addressRows"
          :key="row.label"
          class="address-row"
        >
          <div><strong>{{ row.label }}</strong><code>{{ row.value }}</code></div>
          <v-btn
            size="small"
            variant="text"
            :aria-label="'复制' + row.label"
            @click="copy(row)"
          >
            复制
          </v-btn>
        </div>
      </section>
    </div>
    <div
      v-if="notice"
      class="notice"
      role="status"
    >
      {{ notice }}
    </div>
    <v-divider />
    <div class="web-option">
      <span>也可在此浏览器完成配置。</span>
      <v-btn
        variant="outlined"
        @click="$emit('continue-web')"
      >
        继续使用网页版
      </v-btn>
    </div>
  </v-card>
</template>

<script setup>
import {computed, onBeforeUnmount, ref} from 'vue';
import {downloadConsoleRelease, withRequestTimeout} from '@/utils/consoleRelease.js';

const props = defineProps({
  release: {type: Object, required: true}, addresses: {type: Object, required: true}, resuming: Boolean,
});
defineEmits(['continue-web']);
const size = computed(() => (props.release.sizeBytes / 1048576).toFixed(1));
const addressRows = computed(() => [
  {label: '学校网页地址', value: props.addresses.website},
  ...(props.addresses.separate ? [{label: 'KV 服务地址', value: props.addresses.api}] : []),
]);
const busy = ref(false);
const notice = ref('');
const lifetime = new window.AbortController();
onBeforeUnmount(() => lifetime.abort());

async function copy(row) {
  try {
    await navigator.clipboard.writeText(row.value);
    notice.value = row.label + '已复制。';
  } catch {
    notice.value = '请选中地址文字并复制。';
  }
}

async function download() {
  if (busy.value) return;
  busy.value = true;
  notice.value = '正在下载并核对文件…';
  try {
    const blob = await withRequestTimeout(lifetime.signal, 300000, signal => downloadConsoleRelease(props.release, signal));
    if (lifetime.signal.aborted) return;
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = props.release.fileName;
      link.click();
      notice.value = '文件校验通过，已交给浏览器下载。解压后打开 NPEduConsole.App.exe。';
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  } catch {
    if (!lifetime.signal.aborted) notice.value = '下载或文件校验未完成。可以重试，也可继续使用网页版。';
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.handoff { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; padding: clamp(18px, 3vw, 32px); align-items: start; }
.handoff h2 { font-size: 1.5rem; }
.handoff h3 { font-size: 1.05rem; }
.handoff p, .package-meta, .web-option > span { color: rgba(var(--v-theme-on-surface), .76); }
.handoff p { margin: 8px 0 18px; line-height: 1.65; }
.package-meta, details { margin-top: 10px; font-size: .875rem; }
details summary { cursor: pointer; width: fit-content; }
code { display: block; margin-top: 4px; overflow-wrap: anywhere; user-select: all; }
.address-panel { min-width: 0; border-radius: 12px; padding: 16px; background: rgba(var(--v-theme-on-surface), .055); }
.address-row, .web-option { display: flex; align-items: center; gap: 12px; justify-content: space-between; }
.address-row + .address-row { margin-top: 16px; }
.address-row > div { min-width: 0; }
.notice { padding: 0 clamp(18px, 3vw, 32px) 14px; }
.web-option { padding: 14px clamp(18px, 3vw, 32px); flex-wrap: wrap; }
@media (max-width: 700px) { .handoff { grid-template-columns: 1fr; gap: 18px; } }
</style>
