<template>
  <v-alert
    class="mb-4"
    type="info"
    variant="tonal"
  >
    <h2 class="text-h6 font-weight-medium">
      {{ entry ? '在 NPEduConsole 办理学校管理' : retiredSection ? `网页版已停止办理${guide.title}` : '在 NPEduConsole 查看审计记录' }}
    </h2>
    <template v-if="entry">
      <p class="mt-2">
        使用 NPEduConsole 0.1.13 或更新版本，登录并选择同一所学校。当前学期请打开「学校总览」。需要核对其他学期时，从「班级与教务 → 学期管理 → 查看诊断」进入。
      </p>
    </template>
    <template v-else-if="retiredSection">
      <p class="mt-1 text-break">
        原学校：{{ school.name }}（编号 {{ school.id }}）
      </p>
      <p class="text-break">
        {{ term ? `${originalTerm ? '原学期' : '所选学期'}：${term.name}（编号 ${term.id}）` : guide.emptyTerm }}
      </p>
      <p
        v-if="accountId"
        class="text-break"
      >
        原账号编号：{{ accountId }}
      </p>
      <p
        v-if="teachingTarget"
        class="text-break"
      >
        原教学空间编号：{{ teachingTarget.space }} · 科目编号：{{ teachingTarget.subject }}<span v-if="teachingTarget.teacher"> · 教师编号：{{ teachingTarget.teacher }}</span>
      </p>
      <template v-if="screenTarget">
        <p
          v-if="screenTarget.classId"
          class="text-break"
        >
          原班级编号：{{ screenTarget.classId }}
        </p>
        <p
          v-if="screenTarget.binding"
          class="text-break"
        >
          原大屏绑定编号：{{ screenTarget.binding }}
        </p>
      </template>
      <p class="mt-2">
        {{ guide.instructions }}
      </p>
      <p
        v-if="['npep-study', 'npep-seating'].includes(retiredSection) && term?.status !== 'ACTIVE'"
        class="mt-1 text-body-2"
      >
        原学期未启用。学校自习仅办理启用学期，请先向学校核对原学期。
      </p>
    </template>
    <p
      v-else
      class="mt-1"
    >
      在 Windows 上打开 NPEduConsole，登录并选择同一所学校，再从左栏进入「审计记录」。也可在本页查询。
    </p>
    <p
      v-if="downloadChecked && !release"
      class="mt-1 text-body-2"
    >
      本站暂未提供可校验的 Windows x64 下载。
    </p>
    <div class="d-flex flex-wrap align-center ga-2 mt-3">
      <v-btn
        v-if="release"
        color="primary"
        prepend-icon="mdi-download"
        :loading="busy"
        @click="download"
      >
        获取 Windows 管理端
      </v-btn>
      <v-btn
        v-if="!retiredSection && !entry"
        variant="text"
        @click="$emit('continue-web')"
      >
        继续使用网页版
      </v-btn>
      <v-btn
        v-if="retiredSection === 'overview'"
        variant="text"
        :to="{path: '/settings', query: {section: 'diagnostics'}}"
      >
        浏览器故障诊断
      </v-btn>
    </div>
    <p
      v-if="release"
      class="mt-2 text-body-2"
    >
      Windows x64 · {{ release.version }} · {{ (release.sizeBytes / 1048576).toFixed(1) }} MiB
    </p>
    <p
      v-if="notice"
      class="mt-2 text-body-2"
      role="status"
    >
      {{ notice }}
    </p>
  </v-alert>
</template>

<script setup>
import {computed, onMounted, onUnmounted, ref} from 'vue';
import {getConsoleRelease, saveConsoleRelease} from '@/utils/consoleRelease.js';

defineEmits(['continue-web']);
const props = defineProps({
  retiredSection: {type: String, default: ''},
  entry: Boolean,
  school: {type: Object, default: null},
  term: {type: Object, default: null},
  accountId: {type: String, default: ''},
  teachingTarget: {type: Object, default: null},
  screenTarget: {type: Object, default: null},
  originalTerm: Boolean,
  checkedRelease: {type: Object, default: null},
});
const guides = {
  overview: {title: '管理总览', emptyTerm: '本链接按学校核对。桌面学校总览会显示真实的当前启用学期状态。',
    instructions: '使用 NPEduConsole 0.1.13 或更新版本，登录并选择原学校。查看当前学期时打开「学校总览」；查看指定学期时，从「班级与教务 → 学期管理 → 选中原学期 → 查看诊断」进入。浏览器故障包可在「设置 → 故障诊断」下载。'},
  audit: {title: '审计记录', emptyTerm: '按学校查询审计，不需要选择学期。', instructions: '在 Windows 上打开 NPEduConsole，登录并选择原学校，再从左栏进入「审计记录」。'},
  students: {title: '学生名单', instructions: '在 Windows 上打开 NPEduConsole，登录并选择原学校，进入「班级与教务 → 学期管理」，选中原学期后打开「班级与名单」。'},
  'npep-seating': {title: '自习座位表', instructions: '在 Windows 上打开 NPEduConsole，登录并选择原学校，进入「班级与教务 → 学校自习」，选中行政班后打开「座位图与逐屏状态」。'},
  'npep-study': {title: '自习监测', instructions: '在 Windows 上打开 NPEduConsole（0.1.7 或更新），登录并选择原学校。从「班级与教务 → 学校自习」办理策略、场次和照片，或从班级详情的「本班自习」查询近期报告。'},
  'npep-devices': {title: '大屏互联', emptyTerm: '互联设备历史按学校核对，预授权与接入审批使用当前启用学期。',
    instructions: '使用 NPEduConsole 0.1.12 或更新版本，登录并选择原学校，打开「教室设备 → 大屏互联」。核对原班和绑定后办理预授权、现场短码审批或采集设备策略。原生运行历史和设备摘要从「教室设备」查询，教室现场仍用 NPEduTools 确认接入。'},
  organization: {title: '高级组织批量导入', emptyTerm: '请在 Console 明确选择目标学期，或新建空白草稿。',
    instructions: '使用 NPEduConsole 0.1.8 或更新版本。到「班级与教务 → 开学组织导入」办理。归档学期请从「学期管理 → 选中原学期 → 批量更正」进入。首次建校仍可使用本站首次配置。'},
  migration: {title: '服务器迁移', emptyTerm: '迁移包按学校导出，包含该校各学期的数据。',
    instructions: '在源服务器用 NPEduConsole 0.1.8 或更新版本登录并选择原学校，再从左栏打开「学校迁移」。管理员可查看准备情况，由本校所有者验证身份并导出加密包。在空白目标服务器，从 Console 登录页打开「首次配置学校服务器 → 从迁移包恢复」，也可在目标网页的「/setup → 从旧服务器迁入整校数据」办理。'},
  terms: {title: '学期运维', emptyTerm: '请在原学校的学期管理中选择要办理的学期。',
    instructions: '在 NPEduConsole 0.1.8 或更新版本登录，选择原学校，从「班级与教务 → 学期管理」进入。已有归档学期时可选中原学期建立草稿或重新启用。已初始化但还没有任何学期时，点「建立空白草稿」。'},
  accounts: {title: '账号与管理员', emptyTerm: '账号按学校办理，无需选择学期。',
    instructions: '在 NPEduConsole 0.1.9 或更新版本登录，选择原学校，打开左栏「账号与权限」。如有原账号编号，在「全部账号」按编号查找。忘记本地所有者 PIN 可用登录页的「忘记所有者 PIN」。'},
  structure: {title: '组织与班级', emptyTerm: '尚未指定学期。请在原学校的学期管理中选择要办理的学期。',
    instructions: '在 NPEduConsole 0.1.10 或更新版本登录，选择原学校。维护年级或班级请从「班级与教务 → 学期管理 → 选中原学期 → 班级与名单」进入。办理科目与任课请打开该学期的「教学安排与师资」，总览待办可直接打开原对象。校名与教师登录方式从「账号与权限 → 教师登录设置」办理。'},
  teachers: {title: '教师分配', emptyTerm: '只建教师账号及全校快捷词可以不选学期。',
    instructions: '使用 NPEduConsole 0.1.11 或更新版本。打开「班级与教务 → 教师账号 → 批量导入与分配」核对访问、邀请及本批初始 PIN。单个教师改 PIN 或恢复从教师账号页办理，岗位从原学期的「教学安排与师资」进入，岗位联动规则在「师资核对」，快捷词在「作业录入设置」。'},
  screens: {title: '大屏设备', emptyTerm: '没有启用学期时，仍可按原学期和绑定编号核对历史大屏。',
    instructions: '使用 NPEduConsole 0.1.11 或更新版本，选择原学校，打开「教室设备 → 大屏账号与值守」。核对原学期、班级和绑定编号，同班有多台屏时请选定原绑定。学期启用留下的待安排大屏按原启用轮次办理。快捷截止时间从「班级与教务 → 作业录入设置」维护。现场配对和大屏互联继续使用原入口。'},
};
const guide = computed(() => guides[props.retiredSection]);
const release = ref(null);
const downloadChecked = ref(false);
const busy = ref(false);
const notice = ref('');
const lifetime = new window.AbortController();

onMounted(async () => {
  const found = window.crypto?.subtle ? props.checkedRelease ?? await getConsoleRelease(lifetime.signal) : null;
  if (lifetime.signal.aborted) return;
  release.value = found;
  downloadChecked.value = true;
});
onUnmounted(() => lifetime.abort());

async function download() {
  if (busy.value || !release.value) return;
  busy.value = true;
  notice.value = '正在下载并核对文件…';
  try {
    await saveConsoleRelease(release.value, lifetime.signal);
    if (!lifetime.signal.aborted) notice.value = '文件校验通过。解压后打开 NPEduConsole.App.exe。';
  } catch {
    if (!lifetime.signal.aborted) notice.value = props.retiredSection || props.entry
      ? '下载或文件校验未完成。请刷新页面后重试，或向学校获取 Windows 管理端。'
      : '下载或文件校验未完成。请刷新页面后重试，或继续使用网页版。';
  } finally {
    if (!lifetime.signal.aborted) busy.value = false;
  }
}
</script>
