<template>
  <v-alert
    class="mb-4"
    type="warning"
    variant="tonal"
  >
    网页大屏已停用。<span v-if="pending">本机有旧草稿或待核对作业，请在解除绑定前导出，不会自动提交。</span>
    <span v-else>请核对原浏览器绑定。验证不会登录或占用设备。</span>
    <v-btn
      variant="text"
      @click="open = true"
    >
      核对并导出
    </v-btn>
  </v-alert>
  <v-dialog
    v-model="open"
    max-width="500"
    aria-label="核对旧网页作业"
    :persistent="busy"
    @after-leave="reset"
  >
    <v-card title="核对旧网页作业">
      <v-card-text>
        <p class="mb-4">
          请在原浏览器验证原大屏账号。导出后请与班笺核对，避免重复录入。
        </p>
        <v-form @submit.prevent="download">
          <v-text-field
            v-model="schoolCode"
            label="学校代码"
          />
          <v-text-field
            v-model="loginCode"
            label="大屏账号"
          />
          <v-text-field
            v-model="pin"
            label="大屏 PIN"
            type="password"
            autocomplete="off"
          />
          <p role="status">
            {{ message }}
          </p>
          <div class="d-flex justify-end mt-3 ga-2">
            <v-btn
              :disabled="busy"
              variant="text"
              @click="open = false"
            >
              关闭
            </v-btn>
            <v-btn
              type="submit"
              :loading="busy"
              :disabled="!schoolCode.trim() || !loginCode.trim() || !pin || busy"
              color="primary"
            >
              验证并导出
            </v-btn>
          </div>
        </v-form>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<script setup>
import axios from "axios";
import {ref} from "vue";
import {getServerUrl} from "@/utils/serverUrl";
import {recoveryRecords} from "@/utils/retireBrowserScreen";

defineProps({pending: Boolean});
const open = ref(false), busy = ref(false), message = ref("");
const schoolCode = ref(""), loginCode = ref(""), pin = ref("");
function reset() {
  schoolCode.value = loginCode.value = pin.value = message.value = "";
}

async function download() {
  if (busy.value) return;
  busy.value = true;
  message.value = "";
  try {
    const deviceFingerprint = localStorage.getItem("npclassworks-device-id");
    if (!deviceFingerprint) throw new Error("Missing device");
    const server = getServerUrl();
    const response = await axios.post("/api/v2/classroom-screens/recover-local", {
      schoolCode: schoolCode.value, loginCode: loginCode.value, pin: pin.value, deviceFingerprint,
    }, {baseURL: server, timeout: 12000});
    if (!open.value || server !== getServerUrl() || deviceFingerprint !== localStorage.getItem("npclassworks-device-id")) return;
    const {records, damaged, unbound} = recoveryRecords(response.data?.data?.bindingId);
    const warning = (damaged ? "部分记录损坏，已保留在本机。" : "")
      + (unbound ? "存在无法确认班级的记录，请联系管理员。" : "");
    if (!records.length) {
      message.value = warning || "核验成功，本机没有该账号的待核对作业。";
      return;
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(records, null, 2)], {type: "application/json"}));
    link.download = "班笺-待核对作业.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    message.value = `已请求下载 ${records.length} 条记录，原始内容仍保留在本机。请确认文件已保存。` + warning;
  } catch {
    message.value = "未能导出。请检查网络和原账号，或联系学校管理员。本机记录已保留。";
  } finally {
    pin.value = "";
    busy.value = false;
  }
}
</script>
