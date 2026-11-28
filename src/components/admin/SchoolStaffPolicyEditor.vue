<template>
  <v-card
    class="rounded-lg"
    variant="tonal"
  >
    <v-card-text>
      <p class="mb-3">
        规则全校适用。此处预览所选学期的岗位提醒，现有任课、职责及访问权限保持原状。
      </p>
      <v-alert
        v-if="message"
        class="mb-3"
        :type="messageType"
        variant="tonal"
        style="white-space: pre-line"
      >
        {{ message }}
      </v-alert>
      <v-switch
        v-for="(label, key) in labels"
        :key="key"
        v-model="form[key]"
        :label="label"
        :disabled="!baseline || busy || Boolean(pending)"
        color="primary"
        hide-details
        @update:model-value="preview = null"
      />
      <div
        v-if="comparison"
        class="my-3"
      >
        <div
          v-for="(label, key) in labels"
          :key="key"
        >
          {{ label }}：学校当前{{ flag(comparison.policies[key]) }} · 草稿{{ flag(form[key]) }}
        </div>
      </div>
      <div
        v-if="preview"
        class="my-3"
        data-testid="staff-policy-impact"
      >
        <strong>{{ preview.current.term?.name ?? '本校暂无启用学期' }} · 新增 {{ preview.added.length }} 项，消失 {{ preview.removed.length }} 项</strong>
        <ul class="pl-4">
          <li
            v-for="row in preview.added"
            :key="row.key"
          >
            新增 · {{ row.message }}
          </li>
          <li
            v-for="row in preview.removed"
            :key="row.key"
          >
            消失 · {{ row.message }}
          </li>
        </ul>
      </div>
      <div class="d-flex flex-wrap ga-2 mt-3">
        <v-btn
          v-if="pending"
          color="primary"
          :loading="busy"
          @click="run(verify)"
        >
          核对本次回执
        </v-btn>
        <v-btn
          v-else-if="comparison"
          color="primary"
          :disabled="busy"
          @click="acceptComparison"
        >
          按学校当前值重新核对
        </v-btn>
        <v-btn
          v-else-if="preview"
          color="primary"
          :loading="busy"
          @click="run(save)"
        >
          确认保存联动规则
        </v-btn>
        <v-btn
          v-else-if="baseline"
          color="primary"
          :disabled="!dirty"
          :loading="busy"
          @click="run(check)"
        >
          预览规则影响
        </v-btn>
        <v-btn
          v-else
          variant="tonal"
          :loading="busy"
          @click="run(load)"
        >
          读取规则
        </v-btn>
      </div>
    </v-card-text>
  </v-card>
</template>

<script setup>
import {computed, onScopeDispose, ref, watch} from "vue";
import {classworksV2Api as api, describeApiError} from "@/utils/classworksV2Client";
import {randomRequestId} from "@/utils/randomRequestId";

const props = defineProps({
  schoolId: {type: String, required: true},
  termId: {type: String, required: true},
});
const emit = defineEmits(["changed", "denied"]);
const labels = {
  gradeLeaderMustBeHomeroom: "年级组长需兼任本年级班主任",
  gradeLeaderMustTeach: "年级组长需在本年级任课",
  homeroomMustTeach: "班主任需在本年级任课",
};
const baseline = ref(null), comparison = ref(null), preview = ref(null), pending = ref(null);
const form = ref({}), busy = ref(false), message = ref(""), messageType = ref("info");
const flag = value => value ? "启用" : "关闭";
const keys = Object.keys(labels);
const fields = () => baseline.value ? keys.filter(key => baseline.value.policies[key] !== form.value[key]) : [];
const dirty = computed(() => fields().length > 0);
let generation = 0;

function notify(text, type = "info") {
  message.value = text;
  messageType.value = type;
}

function bind(current) {
  baseline.value = current;
  form.value = {...current.policies};
  preview.value = comparison.value = null;
}

async function run(action) {
  if (busy.value || !props.schoolId || !props.termId) return;
  const token = generation, school = props.schoolId, term = props.termId;
  const current = () => generation === token;
  busy.value = true;
  try { await action({school, term, current}); }
  catch (error) {
    if (current() && error.response?.status === 403 && error.response.data?.code === "SCHOOL_ADMIN_REQUIRED") {
      baseline.value = comparison.value = preview.value = pending.value = null;
      form.value = {};
      emit("denied");
    } else if (current()) {
      notify(describeApiError(error, "暂时无法读取或保存岗位联动规则。请核对连接后重试。"), "warning");
    }
  } finally {
    if (current()) busy.value = false;
  }
}

async function load({school, term, current}) {
  const snapshot = await api.staffResponsibilityPolicy(school, term);
  if (current()) bind(snapshot);
}

function payload() {
  const included = fields();
  return {termId: baseline.value.term?.id ?? null, scopeVersion: baseline.value.scopeVersion,
    changes: Object.fromEntries(included.map(key => [key, form.value[key]])),
    expected: Object.fromEntries(included.map(key => [key, baseline.value.policies[key]]))};
}

function compare(current) {
  preview.value = null;
  comparison.value = current;
  notify("学校规则或受影响的岗位已变化。本次没有写入。请核对学校当前值及保留的草稿。", "warning");
}

function acceptComparison() {
  const draft = payload().changes;
  bind(comparison.value);
  form.value = {...form.value, ...draft};
  notify("已核对学校当前值，可以重新预览草稿。");
}

async function check({school, current}) {
  const result = await api.previewStaffResponsibilityPolicy(school, payload());
  if (!current()) return;
  if (result.state === "READY") {
    preview.value = result;
    notify("");
  } else compare(result.current);
}

async function save(scope) {
  const input = {...payload(), previewVersion: preview.value.version, requestId: randomRequestId()};
  pending.value = input;
  try {
    const result = await api.updateStaffResponsibilityPolicy(scope.school, input);
    if (!scope.current()) return;
    pending.value = null;
    if (result.state === "APPLIED") finish(result.receipt, result.current);
    else compare(result.current);
  } catch (error) {
    if (!scope.current()) return;
    const status = error.response?.status;
    if (status && status !== 408 && status < 500) {
      pending.value = null;
      throw error;
    }
    await verify(scope);
  }
}

async function verify({school, term, current}) {
  const request = pending.value;
  let receipt;
  try { receipt = await api.staffResponsibilityPolicyReceipt(school, request.requestId); }
  catch (error) {
    if (error.response?.data?.code !== "STAFF_POLICY_RECEIPT_NOT_FOUND") throw error;
  }
  const snapshot = await api.staffResponsibilityPolicy(school, term);
  if (!current()) return;
  if (receipt) {
    pending.value = null;
    finish(receipt, snapshot);
  } else {
    preview.value = null;
    comparison.value = snapshot;
    pending.value = null;
    const same = Object.entries(request.changes).every(([key, value]) => snapshot.policies[key] === value);
    notify(same ? "服务器当前值与提交一致，暂未查到本账号回执。" :
      "暂未查到本账号回执，服务器当前值与提交不同。请重新核对。", "warning");
  }
}

function finish(receipt, current) {
  bind(current);
  const text = receipt.changedFields.map(key =>
    `${labels[key]}：本人当时保存为${flag(receipt.policies[key])}，服务器现在为${flag(current.policies[key])}`);
  notify(["已确认本账号的保存回执。", ...text].join("\n"), "success");
  emit("changed");
}

watch(() => [props.schoolId, props.termId], () => {
  generation++;
  baseline.value = comparison.value = preview.value = pending.value = null;
  form.value = {};
  busy.value = false;
  notify("");
  void run(load);
}, {immediate: true, flush: "sync"});
onScopeDispose(() => generation++);
</script>
