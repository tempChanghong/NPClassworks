<template>
  <v-app-bar
    class="classworks-app-bar px-2"
    :class="{'classworks-app-bar--with-nav': showMainNavigation}"
    color="surface"
    flat
  >
    <v-app-bar-title class="classworks-app-bar__brand">
      <div class="font-weight-bold classworks-app-bar__title">
        NPClassworks 作业板
      </div>
      <div class="text-caption text-medium-emphasis">
        热爱创造奇迹。
      </div>
    </v-app-bar-title>
    <v-btn-toggle
      v-if="showMainNavigation"
      :model-value="mode"
      class="classworks-mode-nav"
      color="primary"
      mandatory
      variant="tonal"
      @update:model-value="requestModeChange"
    >
      <v-btn
        title="看作业"
        value="student"
      >
        <v-icon icon="mdi-book-open-variant" />
        <span class="classworks-mode-nav__label">看作业</span>
      </v-btn>
      <v-btn
        title="教师工作台"
        value="teacher"
      >
        <v-badge
          color="warning"
          :content="todayTeacherActions.summary.total"
          :model-value="todayTeacherActions.summary.total > 0"
        >
          <span class="classworks-mode-nav__content">
            <v-icon icon="mdi-account-tie-outline" />
            <span class="classworks-mode-nav__label">教师</span>
          </span>
        </v-badge>
      </v-btn>
    </v-btn-toggle>
    <v-btn
      v-if="showMainNavigation"
      class="classworks-app-bar__settings ml-2"
      icon="mdi-cog-outline"
      title="设置"
      @click="openSettings(mode)"
    />
  </v-app-bar>

  <v-container
    class="classworks-v2-page py-6"
    :class="{
      'classworks-v2-page--student': mode === 'student',
    }"
    fluid
  >
    <v-btn
      v-if="showOobeBack"
      class="mb-4"
      prepend-icon="mdi-arrow-left"
      variant="text"
      @click="returnToOobe"
    >
      返回选择使用方式
    </v-btn>

    <RetiredScreenWork
      v-if="pendingScreenWork || route.query.recover === 'local'"
      :pending="pendingScreenWork"
    />
    <v-progress-linear
      v-if="!appReady"
      aria-label="正在确认使用方式"
      indeterminate
    />

    <ClassworksOobe
      v-else-if="oobeLanding"
      @admin="router.push(schoolManagementEntryPath)"
      @select="beginOobeRole"
    >
      <SchoolListFeedback
        :error="Boolean(schoolListError)"
        :message="schoolListMessage"
        @retry="retrySchools"
      />
    </ClassworksOobe>

    <template v-else-if="mode === 'student'">
      <section
        class="selection-summary"
        aria-label="班级和作业日期"
      >
        <button
          class="selection-summary__identity"
          type="button"
          title="修改选班"
          :aria-label="'修改选班 · ' + store.selectedClassName"
          @click="store.selectionDialog = true"
        >
          <span class="selection-summary__title font-weight-bold">{{ store.selectedClassName || '选择班级' }}</span>
          <v-icon
            icon="mdi-swap-horizontal"
            size="18"
          />
          <span class="selection-summary__description text-medium-emphasis">{{ mobileSelectionDescription }}</span>
        </button>
        <BoardDateNavigator
          v-if="store.selectedWorkspaceIds.length"
          compact
          :date="store.boardDate"
          @change="store.setBoardDate"
        />
        <v-btn
          class="student-tomorrow"
          :disabled="!store.activeWorkspaceIds.length"
          prepend-icon="mdi-bag-checked"
          size="small"
          variant="tonal"
          @click="studentTomorrow?.open()"
        >
          明日核对
        </v-btn>
        <v-menu
          v-model="studentMoreOpen"
          @after-leave="completeStudentTool"
        >
          <template #activator="{props: menuProps}">
            <v-btn
              v-bind="menuProps"
              class="student-more"
              append-icon="mdi-chevron-down"
              size="small"
              variant="text"
            >
              更多
            </v-btn>
          </template>
          <v-list
            aria-label="学生作业更多操作"
            density="compact"
          >
            <v-list-item
              :disabled="!store.activeWorkspaceIds.length"
              prepend-icon="mdi-calendar-week"
              title="一周总览"
              @click="runStudentTool('week')"
            />
            <v-list-item
              :disabled="!store.activeWorkspaceIds.length"
              prepend-icon="mdi-beach"
              title="放假作业"
              @click="runStudentTool('holiday')"
            />
            <v-list-item
              :disabled="!store.activeWorkspaceIds.length"
              prepend-icon="mdi-file-document-edit-outline"
              title="今日更正"
              @click="runStudentTool('corrections')"
            />
            <v-list-item
              :disabled="studentPrint?.disabled"
              prepend-icon="mdi-printer-outline"
              title="打印清单"
              @click="runStudentTool('print')"
            />
            <v-list-item
              :disabled="studentPrint?.disabled"
              prepend-icon="mdi-content-copy"
              title="复制文字清单"
              @click="runStudentTool('text')"
            />
            <v-list-item
              prepend-icon="mdi-clock-outline"
              :title="clockOpen ? '收起时钟' : '显示时钟'"
              @click="clockOpen = !clockOpen"
            />
            <v-divider />
            <v-list-item
              prepend-icon="mdi-tune-variant"
              title="修改选班"
              @click="runStudentTool('selection')"
            />
            <v-list-item
              :disabled="store.feedLoading || store.studentLoading"
              prepend-icon="mdi-refresh"
              title="刷新作业"
              @click="runStudentTool('refresh')"
            />
          </v-list>
        </v-menu>
        <HomeworkWeekButton
          ref="studentWeek"
          :class-name="store.selectedClassName"
          hide-button
        />
        <HomeworkHolidayButton
          ref="studentHoliday"
          :class-name="store.selectedClassName"
          hide-button
        />
        <HomeworkTomorrowButton
          ref="studentTomorrow"
          :class-name="store.selectedClassName"
          hide-button
        />
        <HomeworkCorrectionsButton
          ref="studentCorrections"
          :class-name="store.selectedClassName"
          hide-button
        />
        <HomeworkPrintButton
          ref="studentPrint"
          :class-name="store.selectedClassName"
          :scope-label="selectionDescription"
          hide-button
        />
      </section>
      <classroom-time-card
        v-if="clockOpen"
        class="mb-3"
        compact
      />

      <v-alert
        v-if="store.selectionStorageFailed"
        class="mb-4"
        type="warning"
        variant="tonal"
      >
        选班信息未能更新到本机。重新打开页面时，请核对班级。
      </v-alert>
      <v-alert
        v-if="store.studentNotice"
        class="mb-5"
        closable
        type="info"
        variant="tonal"
        @click:close="store.studentNotice = ''"
      >
        {{ store.studentNotice }}
      </v-alert>

      <v-alert
        v-if="store.studentError || store.studentRecovery"
        class="mb-4"
        :type="store.studentError ? 'error' : 'warning'"
        variant="tonal"
      >
        {{ store.studentError || store.studentRecovery }}
        <v-btn
          :loading="store.studentLoading"
          variant="text"
          @click="retryStudentStartup"
        >
          重新核对
        </v-btn>
      </v-alert>

      <v-skeleton-loader
        v-if="store.studentLoading && !store.studentFeedReadAt"
        type="article, article"
      />

      <template v-else-if="store.selectedWorkspaceIds.length">
        <v-alert
          v-if="store.feedLoadError && store.studentFeedReadAt"
          class="mb-4"
          type="warning"
          variant="tonal"
        >
          作业更新失败，当前显示 {{ new Date(store.studentFeedReadAt).toLocaleTimeString("zh-CN") }} 获取的内容。
          <v-btn
            :loading="store.feedLoading || store.studentLoading"
            variant="text"
            @click="refreshStudentBoard"
          >
            重试
          </v-btn>
        </v-alert>
        <div class="student-mobile-context">
          <v-btn
            v-if="hasRecentStudentEdits"
            variant="tonal"
            color="warning"
            prepend-icon="mdi-file-document-edit-outline"
            @click="studentCorrections?.open()"
          >
            核对今日更正
          </v-btn>
          <PreparationBoard compact />
          <HomeworkSubjectStatus
            attention-only
            compact
          />
        </div>
        <v-skeleton-loader
          v-if="store.feedLoading && (!store.isFeedForCurrentDate || !store.feed.length)"
          class="mt-4"
          type="article, article"
        />
        <v-empty-state
          v-else-if="store.feedLoadError && !store.studentFeedReadAt"
          class="student-empty-state rounded-xl"
          icon="mdi-cloud-alert-outline"
          size="48"
          :text="store.feedLoadError"
          :title="'作业加载失败'"
        >
          <template #actions>
            <v-btn
              color="primary"
              prepend-icon="mdi-refresh"
              variant="tonal"
              @click="refreshStudentBoard"
            >
              重新加载
            </v-btn>
          </template>
        </v-empty-state>

        <OrganizedHomeworkFeed
          v-else-if="store.isFeedForCurrentDate && store.feed.length"
          compact-controls
          completion-enabled
          :load-details="store.loadStudentDetails"
          :publications="store.feed"
          @refresh="refreshStudentBoard"
        />

        <v-empty-state
          v-else-if="store.isFeedForCurrentDate && !store.feedLoading && !store.studentError"
          class="student-empty-state rounded-xl"
          icon="mdi-check-circle-outline"
          size="48"
          text="可以切换到前一天、后一天或选择其他日期查看"
          :title="`${boardDateLabel}尚未录入作业`"
        />
        <div
          class="student-mobile-support"
        >
          <HomeworkSubjectStatus
            compact
            hide-when-attention
          />
        </div>
      </template>
    </template>

    <template v-else>
      <v-progress-linear
        v-if="store.teacherLoading"
        class="mb-4"
        indeterminate
        rounded
      />
      <v-alert
        v-if="store.teacherError && !store.teacherRecovery && ![store.teacherHistoryError, store.teacherActionsError].includes(store.teacherError)"
        class="mb-5"
        closable
        type="error"
        variant="tonal"
        @click:close="store.teacherError = ''"
      >
        {{ store.teacherError }}
      </v-alert>

      <v-alert
        v-if="store.teacherRecovery"
        class="mb-4"
        type="warning"
        variant="tonal"
      >
        {{ store.account ? "暂时无法核对发布设置，请稍后重试。" : "暂时无法验证教师身份，联网后会自动重试。" }}
        <v-btn
          :loading="store.teacherLoading"
          variant="text"
          @click="store.bootstrapTeacher()"
        >
          重试
        </v-btn>
        <v-btn
          v-if="!store.account"
          variant="text"
          @click="signOutTeacher"
        >
          退出账号
        </v-btn>
      </v-alert>

      <v-card
        v-if="showTeacherLogin"
        class="mx-auto rounded-xl"
        max-width="680"
      >
        <v-card-text class="pa-8">
          <v-avatar
            class="d-block mx-auto mb-4"
            color="primary"
            size="72"
            variant="tonal"
          >
            <v-icon
              class="teacher-login-icon"
              icon="mdi-account-tie-outline"
              size="40"
            />
          </v-avatar>
          <div class="text-h5 font-weight-bold mb-2 text-center">
            登录教师工作台
          </div>
          <div class="text-body-1 text-medium-emphasis mb-6 text-center">
            查看并管理自己负责的行政班和走班教学班。
          </div>
          <v-select
            v-model="loginSchoolId"
            :disabled="!schoolListReady || !store.schools.length || localLoginBusy"
            :items="teacherSchoolOptions"
            item-title="title"
            item-value="value"
            label="学校"
            :loading="!schoolListReady && !schoolListError"
            variant="outlined"
          />
          <SchoolListFeedback
            :error="Boolean(schoolListError)"
            :message="schoolListMessage"
            @retry="retrySchools"
          />
          <template v-if="loginSchool?.teacherAuthMode !== 'OAUTH_EMAIL'">
            <v-text-field
              v-model.trim="loginUsername"
              autocomplete="username"
              label="教师短账号"
              prepend-inner-icon="mdi-account-outline"
              variant="outlined"
              @keyup.enter="loginTeacher"
            />
            <v-text-field
              v-model="loginPassword"
              autocomplete="current-password"
              :label="loginSchool?.teacherAuthMode === 'SHARED_PASSWORD' ? '学校通用教师口令' : '个人 PIN'"
              prepend-inner-icon="mdi-lock-outline"
              type="password"
              variant="outlined"
              @keyup.enter="loginTeacher"
            />
            <v-btn
              block
              color="primary"
              :disabled="!loginSchool"
              :loading="localLoginBusy"
              size="large"
              @click="loginTeacher"
            >
              登录
            </v-btn>
            <div class="text-caption text-medium-emphasis text-center mt-3">
              登录状态默认在本设备保留 180 天。连续输错时，请稍后再试。
            </div>
          </template>
          <v-alert
            v-else
            class="mb-4"
            type="info"
            variant="tonal"
          >
            该学校选择了 OAuth 邮箱登录。
          </v-alert>
          <v-divider
            v-if="showOAuthLogin"
            class="my-6"
          />
          <div
            v-if="showOAuthLogin"
            class="d-flex justify-center flex-wrap ga-3"
          >
            <v-btn
              v-for="provider in store.oauthProviders"
              :key="provider.id"
              :color="provider.brandColor || provider.color || 'primary'"
              size="large"
              variant="elevated"
              @click="startOAuthLogin(provider.id)"
            >
              使用 {{ provider.displayName || provider.name }} 登录
            </v-btn>
          </div>
          <v-alert
            v-if="loginSchool?.teacherAuthMode === 'OAUTH_EMAIL' && !store.oauthProviders.length && !providersLoading"
            class="mt-5"
            type="warning"
            variant="tonal"
          >
            该学校要求 OAuth 登录，但后端尚未配置可用的 OAuth 提供者。
          </v-alert>
        </v-card-text>
      </v-card>

      <template v-else-if="store.isTeacherSignedIn">
        <div class="teacher-session-summary mb-2">
          <v-avatar
            color="primary"
            variant="tonal"
            size="34"
          >
            <v-img
              v-if="store.account.avatarUrl"
              :src="store.account.avatarUrl"
              cover
            />
            <span v-else>{{ Array.from(teacherName)[0] }}</span>
          </v-avatar>
          <div class="teacher-session-summary__copy">
            <div class="font-weight-bold">
              {{ teacherName }}
            </div>
            <div
              v-if="!isCompactTeacher || teacherTask !== 'compose'"
              class="text-caption"
            >
              已授权 {{ store.teacherWorkspaces.length }} 个教学空间
            </div>
          </div>
          <v-menu ref="accountMenu">
            <template #activator="{props: menuProps}">
              <v-btn
                v-bind="menuProps"
                append-icon="mdi-chevron-down"
                variant="text"
              >
                账号
              </v-btn>
            </template>
            <v-list>
              <v-list-item
                v-if="canOpenAdmin"
                prepend-icon="mdi-school-outline"
                title="学校管理"
                @click="router.push(schoolManagementEntryPath)"
              />
              <v-list-item
                v-if="store.account.provider === 'school-local'"
                prepend-icon="mdi-lock-reset"
                title="修改 PIN"
                @click="changePinDialog = true"
              />
              <v-list-item
                prepend-icon="mdi-logout"
                title="退出教师账号"
                @click="signOutTeacher"
              />
            </v-list>
          </v-menu>
          <v-spacer />
          <v-menu @after-leave="openTeacherTool">
            <template #activator="{props: menuProps}">
              <v-btn
                v-bind="menuProps"
                append-icon="mdi-chevron-down"
                variant="text"
              >
                更多
              </v-btn>
            </template>
            <v-list>
              <v-list-item
                title="明日核对"
                prepend-icon="mdi-bag-checked"
                @click="teacherTool = 'tomorrow'"
              />
              <v-list-item
                title="放假作业"
                prepend-icon="mdi-beach"
                @click="teacherTool = 'holiday'"
              />
            </v-list>
          </v-menu>
          <HomeworkHolidayButton
            ref="teacherHoliday"
            teacher
            hide-button
          />
          <HomeworkTomorrowButton
            ref="teacherTomorrow"
            teacher
            hide-button
          />
        </div>

        <v-alert
          v-if="teacherComposer?.interruptedLabel"
          class="mb-4"
          type="warning"
          variant="tonal"
        >
          「{{ teacherComposer.interruptedLabel }}」未收到保存成功的回执。请先核对发布记录，输入仅保留在当前页面。
          <div class="d-flex flex-wrap ga-2 mt-2">
            <v-btn
              :disabled="teacherComposer.requestBusy"
              variant="tonal"
              @click="teacherComposer.recoverInterrupted()"
            >
              找回上次输入
            </v-btn>
            <v-btn
              :disabled="teacherComposer.requestBusy"
              variant="text"
              @click="teacherComposer.discardInterrupted()"
            >
              放弃上次输入
            </v-btn>
          </div>
        </v-alert>

        <v-btn-toggle
          v-if="isCompactTeacher"
          :model-value="teacherTask"
          class="teacher-task-nav mb-4"
          color="primary"
          mandatory
          variant="tonal"
          @click.capture="initialTaskPending = false"
          @update:model-value="teacherTask = $event"
        >
          <v-btn value="actions">
            待处理
            <v-badge
              v-if="todayTeacherActions.summary.total"
              color="warning"
              inline
              :content="todayTeacherActions.summary.total"
            />
          </v-btn>
          <v-btn value="compose">
            {{ editingPublication ? "编辑发布" : "新建发布" }}
          </v-btn>
          <v-btn value="records">
            发布记录
          </v-btn>
        </v-btn-toggle>

        <v-alert
          v-if="isCompactTeacher && teacherTask === 'compose' && (store.teacherHistoryError || store.teacherActionsError)"
          class="mb-4"
          type="warning"
          variant="tonal"
        >
          列表暂未更新，刷新只会读取最新记录。
          <v-btn
            variant="text"
            @click="store.refreshTeacherLists()"
          >
            刷新列表
          </v-btn>
        </v-alert>
        <v-alert
          v-if="store.teacherActionsError && (!isCompactTeacher || teacherTask === 'actions')"
          class="mb-4"
          type="warning"
          variant="tonal"
        >
          待处理事项未能更新。<span>{{ store.teacherActionsError }}</span>
          <v-btn
            variant="text"
            @click="store.refreshTeacherActionCenter()"
          >
            重试
          </v-btn>
        </v-alert>
        <TeacherActionCenter
          v-if="!store.teacherActionsError || store.teacherActionCenter.items.length"
          v-show="!isCompactTeacher || teacherTask === 'actions'"
          :busy-id="teacherActionBusyId"
          :center="todayTeacherActions"
          :loading="store.teacherActionCenterLoading"
          @page="store.refreshTeacherActionCenter($event)"
          @certify="certifyActionItem"
          @edit="openTeacherEditor($event, {certifyAfterSave: true})"
          @history="openHistory($event, 'teacher')"
          @refresh="store.refreshTeacherActionCenter()"
          @restore="restoreActionItem"
        />

        <v-row>
          <v-col
            v-show="!isCompactTeacher || teacherTask === 'compose'"
            cols="12"
            lg="7"
          >
            <publication-composer
              :key="store.account?.id"
              ref="teacherComposer"
              :confirm-after-save="certifyAfterEditPublicationId === editingPublication?.id"
              :editing-publication="editingPublication"
              @cancel="cancelTeacherEditor"
              @draft-blocked="showDraftProblem"
              @published="showPublishedMessage"
              @reload-latest="editingPublication = $event"
              @resume-failed="resumeFailedSubmission"
            />
          </v-col>
          <v-col
            v-show="showTeacherRecords"
            cols="12"
            lg="5"
          >
            <v-alert
              v-if="store.teacherHistoryError"
              class="mb-4"
              type="warning"
              variant="tonal"
            >
              发布记录未能更新。<span>{{ store.teacherHistoryError }}</span>
              <v-btn
                variant="text"
                @click="store.refreshTeacherPublications()"
              >
                重试
              </v-btn>
            </v-alert>
            <TeacherPublicationManager
              v-if="!store.teacherHistoryError || store.teacherHistoryPage || store.teacherPublications.length"
              :active="showTeacherRecords"
              :history="store.teacherHistoryPage"
              :read-error="Boolean(store.teacherHistoryError)"
              :load-page="store.refreshTeacherPublications"
              :trash-enabled="store.teacherTrashEnabled"
              :loading="store.teacherPublicationsLoading"
              :publications="store.teacherPublications"
              @trash="withTeacherDetail($event, openTrash)"
              @certify="certifyPublication"
              @clone="clonePublication"
              @edit="withTeacherDetail($event, openTeacherEditor)"
              @history="withTeacherDetail($event, item => openHistory(item, 'teacher'))"
              @delivery="withTeacherDetail($event, openNotificationDelivery)"
              @refresh="store.refreshTeacherPublications()"
              @withdraw="withdrawPublication"
            />
          </v-col>
        </v-row>
      </template>
    </template>
  </v-container>

  <class-selection-dialog
    v-model="store.selectionDialog"
    @back="returnToOobe"
  />
  <HomeworkTrashDialog
    ref="trashDialog"
    :mode="mode"
  />
  <publication-history-dialog
    v-if="historyDialog"
    v-model="historyDialog"
    :mode="historyMode"
    :publication="historyPublication"
    @changed="handleHistoryChanged"
    @refreshed="historyPublication = $event"
  />
  <NotificationDeliveryDialog
    v-if="notificationDeliveryDialog"
    v-model="notificationDeliveryDialog"
    :publication="deliveryPublication"
  />
  <PublicationResultDialog
    v-if="publicationResultDialog"
    v-model="publicationResultDialog"
    :publication="publicationResult"
    @inspect-delivery="inspectResultDelivery"
  />
  <v-dialog
    v-model="changePinDialog"
    max-width="480"
    :persistent="changePinPending"
    scrollable
    @after-enter="currentPinField?.focus()"
    @after-leave="accountMenu?.activatorEl?.focus()"
  >
    <v-card class="rounded-xl">
      <v-card-title class="pa-5 pb-2">
        修改个人 PIN
      </v-card-title>
      <v-card-text class="px-5 pt-3">
        <v-alert
          v-if="changePinError"
          class="mb-4"
          closable
          close-label="关闭修改提示"
          type="error"
          variant="tonal"
          @click:close="changePinError = ''"
        >
          {{ changePinError }}
        </v-alert>
        <v-text-field
          ref="currentPinField"
          v-model="currentPin"
          autocomplete="current-password"
          :disabled="changePinPending"
          inputmode="numeric"
          label="当前 PIN"
          type="password"
          variant="outlined"
          @update:model-value="changePinError = ''"
        />
        <v-text-field
          ref="newPinField"
          v-model="newPin"
          autocomplete="new-password"
          :disabled="changePinPending"
          hint="4～8位数字"
          inputmode="numeric"
          label="新 PIN"
          persistent-hint
          type="password"
          variant="outlined"
          @update:model-value="changePinError = ''"
          @keydown.enter.prevent="changePin"
        />
      </v-card-text>
      <v-card-actions class="px-5 pb-5">
        <v-spacer />
        <v-btn
          :disabled="changePinPending"
          @click="changePinDialog = false"
        >
          取消
        </v-btn>
        <v-btn
          color="primary"
          :disabled="changePinPending"
          :loading="changePinBusy"
          variant="flat"
          @click="changePin"
        >
          确认修改
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
  <v-snackbar
    v-model="snackbar"
    :color="snackbarColor"
    location="bottom"
    :timeout="6000"
  >
    <div class="d-flex align-center ga-3">
      <v-icon :icon="snackbarIcon" />
      <div>
        <div class="font-weight-bold">
          {{ snackbarText }}
        </div>
        <div
          v-if="snackbarDetail"
          class="text-body-2 mt-1"
        >
          {{ snackbarDetail }}
        </div>
      </div>
    </div>
    <template #actions>
      <v-btn
        variant="text"
        @click="snackbar = false"
      >
        知道了
      </v-btn>
    </template>
  </v-snackbar>
</template>

<script setup>
import {deadlineBoardDate} from "@/utils/homeworkWeek";
import PreparationBoard from "@/components/v2/PreparationBoard.vue";
import {computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch} from "vue";
import {onBeforeRouteLeave, useRoute, useRouter} from "vue-router";
import {useDisplay} from "vuetify";
import {useClassworksV2Store} from "@/stores/classworksV2";
import {
  classworksV2Api,
  describeApiError,
  getAccountTokens,
  getOAuthProviders,
  loginWithSchoolAccount,
  watchAccountSessionChange,
  startOAuthLogin,
} from "@/utils/classworksV2Client";
import ClassSelectionDialog from "@/components/v2/ClassSelectionDialog.vue";
import ClassroomTimeCard from "@/components/v2/ClassroomTimeCard.vue";
import HomeworkTrashDialog from "@/components/v2/HomeworkTrashDialog.vue";
import HomeworkSubjectStatus from "@/components/v2/HomeworkSubjectStatus.vue";
import HomeworkWeekButton from "@/components/v2/HomeworkWeekButton.vue";
import HomeworkHolidayButton from "@/components/v2/HomeworkHolidayButton.vue";
import HomeworkTomorrowButton from "@/components/v2/HomeworkTomorrowButton.vue";
import HomeworkCorrectionsButton from "@/components/v2/HomeworkCorrectionsButton.vue";
import HomeworkPrintButton from "@/components/v2/HomeworkPrintButton.vue";
import OrganizedHomeworkFeed from "@/components/v2/OrganizedHomeworkFeed.vue";
import BoardDateNavigator from "@/components/v2/BoardDateNavigator.vue";
import ClassworksOobe from "@/components/v2/ClassworksOobe.vue";
import SchoolListFeedback from "@/components/v2/SchoolListFeedback.vue";
import {useCurrentBoardDate} from "@/composables/useCurrentBoardDate";
import {boardDateRelativeLabel} from "@/utils/boardDate";
import {todayActionCenter} from "@/utils/teacherActionCenter";
import {
  teacherPublicationSaveFeedback,
} from "@/utils/screenSaveFeedback";
import {isPublicationRevisionConflict} from "@/utils/publicationConflict";
import {getServerUrl} from "@/utils/socketClient";
import {confirmAction, settleActionDialog} from "@/utils/actionDialog";
import {schoolManagementEntryPath} from "@/utils/schoolManagementEntry.js";
import {
  CLASSWORKS_OOBE_VERSION,
  completeClassworksOobe,
  loadClassworksOobeState,
  rememberClassworksOobeRole,
  saveClassworksOobeState,
} from "@/utils/classworksOobe";

import {hasRetiredWork} from "@/utils/retireBrowserScreen";
const pendingScreenWork = ref(hasRetiredWork());
const RetiredScreenWork = defineAsyncComponent(() => import("@/components/v2/RetiredScreenWork.vue"));
const PublicationComposer = defineAsyncComponent(() => import("@/components/v2/PublicationComposer.vue"));
const TeacherPublicationManager = defineAsyncComponent(() => import("@/components/v2/TeacherPublicationManager.vue"));
const TeacherActionCenter = defineAsyncComponent(() => import("@/components/v2/TeacherActionCenter.vue"));
const PublicationHistoryDialog = defineAsyncComponent(() => import("@/components/v2/PublicationHistoryDialog.vue"));
const NotificationDeliveryDialog = defineAsyncComponent(() => import("@/components/v2/NotificationDeliveryDialog.vue"));
const PublicationResultDialog = defineAsyncComponent(() => import("@/components/v2/PublicationResultDialog.vue"));

const store = useClassworksV2Store();
const {width: viewportWidth} = useDisplay();
const clockOpen = ref(false);
const isCompactTeacher = computed(() => viewportWidth.value < 1280);
const studentWeek = ref(null);
const studentHoliday = ref(null);
const studentTomorrow = ref(null);
const studentCorrections = ref(null);
const studentPrint = ref(null);
const studentMoreOpen = ref(false);
const studentPendingTool = ref("");
function runStudentTool(action) {
  studentPendingTool.value = action;
  studentMoreOpen.value = false;
}
function completeStudentTool() {
  const action = studentPendingTool.value;
  studentPendingTool.value = "";
  if (action === "selection") store.selectionDialog = true;
  if (action === "refresh") void refreshStudentBoard();
  if (action === "week") studentWeek.value?.open();
  if (action === "holiday") studentHoliday.value?.open();
  if (action === "corrections") studentCorrections.value?.open();
  if (action === "print" || action === "text") studentPrint.value?.openPreview(action);
}
const route = useRoute();
const router = useRouter();
const mode = ref("");
const schoolListReady = ref(false);
const schoolListError = ref("");
const schoolListAttempt = ref(0);
const schoolListMessage = computed(() => schoolListError.value ||
  (schoolListReady.value && !store.schools.length ? "当前服务器尚未配置学校。请由学校管理员完成首次初始化。" : ""));
const providersLoading = ref(false);
const appReady = ref(false);
const oobeState = ref(loadClassworksOobeState());
const oobeLanding = ref(false);
const snackbar = ref(false);
const snackbarText = ref("");
const snackbarDetail = ref("");
const snackbarColor = ref("success");
const snackbarIcon = ref("mdi-check-circle-outline");
const editingPublication = ref(null);
const certifyAfterEditPublicationId = ref("");
const teacherComposer = ref(null);
const teacherName = computed(() => store.account?.name || store.account?.username || store.account?.email || "教师");
const teacherTool = ref("");
const teacherTomorrow = ref(null);
const teacherHoliday = ref(null);
function openTeacherTool() {
  if (teacherTool.value === "tomorrow") teacherTomorrow.value?.open();
  if (teacherTool.value === "holiday") teacherHoliday.value?.open();
  teacherTool.value = "";
}

const teacherTask = ref("records");
const initialTaskPending = ref(true);
const teacherActionBusyId = ref("");
watch(() => store.teacherSessionVersion, () => {
  teacherActionBusyId.value = "";
  teacherTask.value = "records";
  initialTaskPending.value = true;
});
watch(teacherTask, () => { initialTaskPending.value = false; }, {flush: "sync"});
watch(() => store.teacherActionCenter, center => {
  if (!initialTaskPending.value || center.skip == null) return;
  initialTaskPending.value = false;
  if (todayActionCenter(center, currentBoardDay.value).summary?.total) teacherTask.value = "actions";
});
const loginSchoolId = ref("");
const loginUsername = ref("");
const loginPassword = ref("");
const localLoginBusy = ref(false);
const changePinDialog = ref(false);
const changePinBusy = ref(false);
const changePinConfirming = ref(false);
const changePinPending = computed(() => changePinConfirming.value || changePinBusy.value);
const changePinError = ref("");
const currentPinField = ref(null);
const newPinField = ref(null);
const accountMenu = ref(null);
const currentPin = ref("");
const newPin = ref("");
watch(changePinDialog, open => {
  if (open) return;
  changePinError.value = "";
  currentPin.value = "";
  newPin.value = "";
});
watch(() => store.teacherSessionVersion, () => { changePinDialog.value = false; });
const trashDialog = ref(null);
function openTrash(item) { trashDialog.value.open(item); }
const historyDialog = ref(false);
const historyPublication = ref(null);
const historyMode = ref("teacher");
const notificationDeliveryDialog = ref(false);
const deliveryPublication = ref(null);
const publicationResultDialog = ref(false);
const publicationResult = ref({});
const currentBoardDay = useCurrentBoardDate();
// Later pages carry revisions and dates, but not the correction text.
const hasRecentStudentEdits = computed(() => store.isFeedForCurrentDate && store.boardDate === currentBoardDay.value &&
  store.feed.some(row => row.type === "ASSIGNMENT" && row.revision > 1 && deadlineBoardDate(row.updatedAt) === currentBoardDay.value));
const boardDateLabel = computed(() => boardDateRelativeLabel(store.boardDate, currentBoardDay.value));
const todayTeacherActions = computed(() => todayActionCenter(store.teacherActionCenter, currentBoardDay.value));
const showTeacherRecords = computed(() => !isCompactTeacher.value || teacherTask.value === "records");
watch(currentBoardDay, () => {
  if (mode.value === "teacher" && store.account) void store.refreshTeacherActionCenter();
});

function showFeedback({
  title,
  detail = "",
  color = "success",
  icon = color === "error" || color === "warning" ? "mdi-alert-outline" : "mdi-check-circle-outline",
}) {
  snackbarText.value = title;
  snackbarDetail.value = detail;
  snackbarColor.value = color;
  snackbarIcon.value = icon;
  snackbar.value = true;
}

const teacherSchoolOptions = computed(() => store.schools.map((school) => ({
  title: school.name,
  value: school.id,
})));
const loginSchool = computed(() => schoolListReady.value && store.schools.find((school) => school.id === loginSchoolId.value));
const showTeacherLogin = computed(() => mode.value === "teacher" && !store.isTeacherSignedIn &&
  !store.teacherRecovery && !store.teacherLoading);
const showOAuthLogin = computed(() => Boolean(
  store.oauthProviders.length &&
  (loginSchool.value?.teacherAuthMode === "OAUTH_EMAIL" || loginSchool.value?.allowOAuthTeacherLogin),
));
const canOpenAdmin = computed(() => store.schoolMemberships.some((membership) =>
  ["OWNER", "ADMIN"].includes(membership.role),
));
const showMainNavigation = computed(() => Boolean(
  appReady.value &&
  !oobeLanding.value &&
  (
    oobeState.value.completed ||
    store.isTeacherSignedIn ||
    store.selection.administrativeClassId),
));
const showOobeBack = computed(() => Boolean(
  appReady.value &&
  !oobeLanding.value &&
  !oobeState.value.completed,
));

const selectionDescription = computed(() => {
  const groups = Object.values(store.selection.courseGroupIds || {})
    .map((id) => store.courseOptions?.subjects
      ?.flatMap((item) => item.courseGroups || [])
      .find((group) => group.id === id)?.name)
    .filter(Boolean);
  return groups.length ? `已选走班：${groups.join("、")}` : "全部课程随行政班，或尚未选择走班课程";
});
const mobileSelectionDescription = computed(() => {
  if (Object.values(store.selection.courseGroupIds || {}).some(Boolean)) return selectionDescription.value;
  const subjects = store.courseOptions?.subjects || [];
  return subjects.length && subjects.every(item => item.followsAdministrativeClass || item.deliveryMode === "ADMIN_CLASS")
    ? "全科随行政班"
    : "可在更多中核对走班";
});
function beginOobeRole(role) {
  if (!["teacher", "student"].includes(role)) return;
  oobeState.value = rememberClassworksOobeRole(role);
  oobeLanding.value = false;
  mode.value = role;
}

async function returnToOobe() {
  if (!await confirmTeacherLeave()) return;
  store.selectionDialog = false;
  oobeState.value = saveClassworksOobeState({
    ...oobeState.value,
    version: CLASSWORKS_OOBE_VERSION,
    completed: false,
  });
  oobeLanding.value = true;
}

function finishRoleOobe(role) {
  oobeState.value = completeClassworksOobe(role);
  oobeLanding.value = false;
  if (route.query.oobe === "1") {
    const nextQuery = {...route.query};
    delete nextQuery.oobe;
    router.replace({path: "/", query: nextQuery});
  }
}

function openSettings(context = mode.value) {
  router.push({path: "/settings", query: {context}});
}

function showDraftProblem(message) {
  teacherTask.value = "compose";
  showFeedback({title: message, color: "warning", icon: "mdi-alert-outline"});
}

async function confirmTeacherLeave() {
  const editor = teacherComposer.value;
  if (editor?.interruptedLabel && !editor.requestBusy) {
    const leave = await confirmAction({
      title: "还有上次提交的输入未处理",
      message: "离开后将无法找回这份输入。请先核对发布记录，或返回工作台找回。",
      confirmText: "放弃上次输入并继续", cancelText: "返回工作台", color: "error",
    });
    if (!leave || disposed || editor !== teacherComposer.value) return false;
  }
  return confirmEditorSwitch();
}

async function confirmEditorSwitch() {
  const editor = teacherComposer.value;
  if (editor?.requestBusy || changePinBusy.value) {
    showFeedback({title: "请等待当前操作完成", color: "warning", icon: "mdi-file-clock-outline"});
    return false;
  }
  if (!editor) return true;
  const version = store.teacherSessionVersion;
  const allowed = await editor.confirmLeave();
  if (disposed || editor !== teacherComposer.value || version !== store.teacherSessionVersion) return false;
  if (!allowed && editor.hasUnsavedChanges) teacherTask.value = "compose";
  return allowed;
}

onBeforeRouteLeave(confirmTeacherLeave);

async function requestModeChange(role) {
  if (["teacher", "student"].includes(role) && role !== mode.value && await confirmTeacherLeave()) mode.value = role;
}

async function signOutTeacher() {
  if (await confirmTeacherLeave()) await store.signOutTeacher();
}

const activeRole = computed(() => appReady.value && !oobeLanding.value ? mode.value : "");
function refreshStudentBoard() {
  if (activeRole.value !== "student" || store.studentLoading) return;
  if (store.studentScopePending || store.studentRecovery || store.studentError || !store.selection.administrativeClassId) {
    return retryStudentStartup();
  }
  return store.loadStudentFeed();
}

async function retryStudentStartup() {
  await store.bootstrapStudent({promptForSelection: false});
  if (!disposed && activeRole.value === "student") finishStudentStartup();
}

function finishStudentStartup() {
  if (store.studentLoading || store.studentError || store.studentRecovery) return;
  if (!store.selection.administrativeClassId || !oobeState.value.completed) store.selectionDialog = true;
  else if (oobeState.value.roleHint !== "student") finishRoleOobe("student");
}

watch(activeRole, async (role, previous, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  store.stopRealtime();
  if (previous === "teacher") {
    loginPassword.value = "";
    store.clearTeacherSessionState();
  }
  if (role !== "student") store.selectionDialog = false;
  const feed = store.setFeedAudience(role);
  if (!role) return;
  if (route.query.mode && route.query.mode !== role) {
    const query = {...route.query};
    delete query.mode;
    void router.replace({path: "/", query});
  }
  const startup = role === "teacher" ? store.bootstrapTeacher() : feed;
  store.startRealtime({activeRole: () => activeRole.value, startup});
  await startup;
  if (current && role === "student") finishStudentStartup();
});

// These entry points used to get the school picker as a side effect of
// bootstrapping the student board. They need only the public school list.
const needsPublicSchools = computed(() => appReady.value && (oobeLanding.value ||
  showTeacherLogin.value));
function retrySchools() {
  if (schoolListMessage.value) schoolListAttempt.value++;
}
watch([needsPublicSchools, schoolListAttempt], async ([needed], _, onCleanup) => {
  schoolListError.value = "";
  schoolListReady.value = false;
  if (!needed) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const schools = await classworksV2Api.schools({signal: controller.signal});
    if (controller.signal.aborted) return;
    store.schools = schools;
    schoolListReady.value = true;
  } catch (error) {
    if (controller.signal.aborted) return;
    schoolListError.value = error.isAxiosError && !error.response
      ? "暂时无法连接学校服务，请检查网络后重试。"
      : describeApiError(error, "无法读取学校列表，请稍后重试。");
  }
});
watch(() => store.schools, (schools) => {
  if (!schools.some(school => school.id === loginSchoolId.value)) loginSchoolId.value = schools[0]?.id || "";
}, {deep: true, immediate: true});
watch(() => store.account, (account) => {
  if (account && activeRole.value === "teacher") finishRoleOobe("teacher");
});
watch(() => store.account?.id, (id, previous) => {
  if (!previous || id === previous) return;
  if (mode.value === "teacher") settleActionDialog(false);
  historyDialog.value = notificationDeliveryDialog.value = publicationResultDialog.value = false;
  historyPublication.value = deliveryPublication.value = null;
  publicationResult.value = {};
  teacherTool.value = "";
  snackbar.value = false;
  cancelTeacherEditor();
});
// Discovery is optional for password login and runs only for OAuth schools.
watch(() => showTeacherLogin.value && !oobeLanding.value &&
  (loginSchool.value?.teacherAuthMode === "OAUTH_EMAIL" || loginSchool.value?.allowOAuthTeacherLogin),
async (needed, _, onCleanup) => {
  if (!needed || store.oauthProviders.length) return;
  let current = true;
  onCleanup(() => { current = false; providersLoading.value = false; });
  providersLoading.value = true;
  try {
    const providers = await getOAuthProviders();
    if (current) store.oauthProviders = providers;
  } catch { /* Password login remains usable. */ }
  finally { if (current) providersLoading.value = false; }
});
watch(() => store.selectionDialog, open => {
  if (!open && activeRole.value === "student" && store.selection.administrativeClassId &&
    (!oobeState.value.completed || oobeState.value.roleHint !== "student")) {
    finishRoleOobe("student");
  }
});

// Mark the actual task surface after Vue commits the view, not the shell paint.
function markOnce(name) {
  if (!globalThis.performance.getEntriesByName?.(name).length) globalThis.performance.mark?.(name);
}
watch(() => appReady.value && !oobeLanding.value && mode.value === "student" &&
  store.studentFeedReadAt && store.isFeedForCurrentDate && !store.feedLoadError, ready => {
  if (ready) markOnce("classworks.student.ready");
}, {flush: "post"});
watch(() => appReady.value && !oobeLanding.value && mode.value === "teacher" && store.isTeacherSignedIn &&
  (!isCompactTeacher.value || teacherTask.value === "compose"), ready => {
  if (ready) markOnce("classworks.teacher.editor");
}, {flush: "post"});

let disposed = false;
let stopWatchingAccount;
onMounted(() => {
  window.addEventListener("storage", refreshPendingWork);
  stopWatchingAccount = watchAccountSessionChange(({external, wasSignedIn}) => {
    if (wasSignedIn && (external || !getAccountTokens().accessToken)) {
      store.clearTeacherSessionState();
    }
  });
  const hasSelection = Boolean(store.selection.administrativeClassId);
  const forceOobe = route.query.oobe === "1";
  const state = oobeState.value;
  if (forceOobe) {
    oobeState.value = saveClassworksOobeState({...state, completed: false});
    oobeLanding.value = true;
  } else if (["teacher", "student"].includes(route.query.mode)) {
    mode.value = route.query.mode;
  } else if (getAccountTokens().accessToken && (!hasSelection || state.roleHint === "teacher")) {
    mode.value = "teacher";
  } else if (hasSelection) {
    mode.value = "student";
    finishRoleOobe("student");
  } else if (state.version === CLASSWORKS_OOBE_VERSION && state.completed && state.roleHint) {
    mode.value = state.roleHint;
  } else {
    oobeLanding.value = true;
  }
  appReady.value = true;
});

function refreshPendingWork() {
  pendingScreenWork.value = hasRetiredWork();
}

onUnmounted(() => {
  window.removeEventListener("storage", refreshPendingWork);
  disposed = true;
  stopWatchingAccount?.();
  store.stopRealtime();
});

async function loginTeacher() {
  if (!schoolListReady.value || localLoginBusy.value) return;
  if (!loginSchool.value || !loginUsername.value || !loginPassword.value) {
    store.teacherError = "请选择学校并输入教师短账号和口令";
    return;
  }
  const version = store.teacherSessionVersion;
  const current = () => !disposed && activeRole.value === "teacher" && version === store.teacherSessionVersion;
  localLoginBusy.value = true;
  store.teacherError = "";
  try {
    await loginWithSchoolAccount({
      schoolCode: loginSchool.value.code,
      username: loginUsername.value,
      password: loginPassword.value,
    }, current);
    if (!current()) return;
    loginPassword.value = "";
    await store.bootstrapTeacher();
  } catch (error) {
    if (current()) store.teacherError = describeApiError(error, "教师登录失败");
  } finally {
    localLoginBusy.value = false;
  }
}

async function changePin() {
  if (changePinPending.value || !changePinDialog.value) return;
  const version = store.teacherSessionVersion;
  const current = () => !disposed && changePinDialog.value && version === store.teacherSessionVersion;
  changePinConfirming.value = true;
  try {
    if (!await confirmTeacherLeave() || !current()) return;
  } finally {
    changePinConfirming.value = false;
  }
  changePinBusy.value = true;
  changePinError.value = "";
  try {
    await classworksV2Api.changeLocalPin({
      currentPin: currentPin.value,
      newPin: newPin.value,
    });
  } catch (error) {
    if (!current()) return;
    changePinError.value = describeApiError(error, "修改 PIN 失败");
    const code = error.response?.data?.code;
    const field = code === "INVALID_TEACHER_PIN" ? newPinField : currentPinField;
    nextTick(() => {
      if (!current()) return;
      field.value?.focus();
      field.value?.select();
    });
    return;
  } finally {
    changePinBusy.value = false;
  }
  if (!current()) return;
  changePinDialog.value = false;
  await store.signOutTeacher();
  showFeedback({title: "PIN 已修改", detail: "请使用新 PIN 重新登录"});
}

// A list preview is deliberately incomplete. Never seed an editor or an
// operation dialog with truncated text or targets from another revision.
let detailRequest = 0;
watch([activeRole, teacherTask, () => store.teacherSessionVersion], () => { detailRequest++; });
async function withTeacherDetail(row, open) {
  const request = ++detailRequest;
  if (!row || !store.teacherHistoryPage) return open(row);
  const server = getServerUrl(), account = store.account?.id;
  const current = () => !disposed && request === detailRequest && activeRole.value === "teacher" &&
    server === getServerUrl() && store.account?.id === account &&
    store.teacherPublications.some(item => item.id === row.id && item.revision === row.revision);
  let detail;
  try {
    detail = await store.latestPublication(row.id);
  } catch (error) {
    if (current()) showFeedback({title: describeApiError(error, "读取发布详情失败，请重试"), color: "error"});
    return;
  }
  if (!current()) return;
  if (detail?.id !== row.id || detail.revision !== row.revision) {
    showFeedback({title: "发布内容已变更，请核对最新记录后重试", color: "warning"});
    void store.refreshTeacherLists();
    return;
  }
  return open(detail);
}

function openHistory(publication, modeValue) {
  historyPublication.value = publication;
  historyMode.value = modeValue;
  historyDialog.value = true;
}

function openNotificationDelivery(publication) {
  deliveryPublication.value = publication;
  notificationDeliveryDialog.value = true;
}

async function openTeacherEditor(publication, {certifyAfterSave = false} = {}) {
  const resumeDraft = teacherComposer.value?.hasUnsavedChanges && editingPublication.value?.id === publication.id;
  if (resumeDraft && teacherComposer.value.requestBusy) {
    void teacherComposer.value.reviewNewerRevision(publication);
    showFeedback({title: "请等待当前操作完成", color: "warning", icon: "mdi-file-clock-outline"});
    return;
  }
  if (!resumeDraft) {
    // Only an in-place editor switch keeps the previous request and its receipt alive.
    if (!teacherComposer.value?.canSwitchDuringSave && !await confirmEditorSwitch()) return;
    editingPublication.value = publication;
  }
  certifyAfterEditPublicationId.value = certifyAfterSave ? publication.id : "";
  teacherTask.value = "compose";
  await nextTick();
  teacherComposer.value?.$el?.scrollIntoView({behavior: "smooth", block: "start"});
  if (resumeDraft) void teacherComposer.value?.reviewNewerRevision(publication);
  if (certifyAfterSave) {
    showFeedback({
      title: "已进入修改并确认流程",
      detail: "内容已载入编辑区；保存后系统会继续确认刚保存的新版本",
      color: "info",
      icon: "mdi-file-check-outline",
    });
  }
}

function resumeFailedSubmission(base, confirmAfterSave) {
  editingPublication.value = base;
  certifyAfterEditPublicationId.value = confirmAfterSave && base ? base.id : "";
  teacherTask.value = "compose";
}

function cancelTeacherEditor() {
  editingPublication.value = null;
  certifyAfterEditPublicationId.value = "";
}

function handleHistoryChanged(publication) {
  const restored = publication.revision !== historyPublication.value?.revision;
  historyPublication.value = publication;
  if (restored) void teacherComposer.value?.reviewNewerRevision(publication);
  showFeedback(restored
    ? {
        title: "历史版本已恢复",
        detail: `当前状态：教师已确认 · 新版本 ${publication.revision}`,
        icon: "mdi-backup-restore",
      }
    : {
        title: "当前版本已通过教师确认",
        detail: `版本 ${publication.revision} · 待处理事项已完成`,
        icon: "mdi-check-decagram-outline",
      });
}

function captureTeacherSession() {
  const version = store.teacherSessionVersion;
  const accountId = store.account?.id;
  const server = getServerUrl();
  return () => !disposed && activeRole.value === "teacher" && store.isTeacherSignedIn &&
    version === store.teacherSessionVersion && accountId === store.account?.id && server === getServerUrl();
}

async function certifyPublication(publication) {
  const current = captureTeacherSession();
  try {
    const certified = await store.certify(publication);
    if (!current()) return;
    showFeedback({
      title: "当前版本已通过教师确认",
      detail: `版本 ${certified.revision} · 待处理事项已完成`,
      icon: "mdi-check-decagram-outline",
    });
  } catch (error) {
    if (current() && isPublicationRevisionConflict(error)) {
      await store.refreshTeacherLists();
      if (!current()) return;
      showFeedback({
        title: "没有确认旧版本",
        detail: "内容已被其他设备修改，请检查最新版本",
        color: "warning",
        icon: "mdi-alert-outline",
      });
    }
  }
}

async function certifyActionItem(item) {
  const current = captureTeacherSession();
  teacherActionBusyId.value = item.id;
  try {
    const certified = await store.certify(item.publication);
    if (!current()) return;
    showFeedback({
      title: "当前版本已通过教师确认",
      detail: `版本 ${certified.revision} · 待处理事项已完成`,
      icon: "mdi-check-decagram-outline",
    });
  } catch (error) {
    if (current() && isPublicationRevisionConflict(error)) {
      await store.refreshTeacherActionCenter({force: true});
      if (!current()) return;
      showFeedback({
        title: "没有确认旧版本",
        detail: "内容刚刚发生变化，请重新检查最新版本",
        color: "warning",
        icon: "mdi-alert-outline",
      });
    }
  } finally {
    if (current() && teacherActionBusyId.value === item.id) teacherActionBusyId.value = "";
  }
}

async function restoreActionItem(item) {
  const current = captureTeacherSession();
  const revision = item.lastCertifiedRevision?.revision;
  if (!revision) return;
  if (!await confirmAction({
    title: "恢复教师确认版本",
    message: `将版本 #${revision} 恢复为当前内容。现有内容仍会保留在版本历史中。`,
    confirmText: "确认恢复",
    color: "warning",
  }) || !current()) return;
  teacherActionBusyId.value = item.id;
  try {
    const restored = await store.restoreRevision(item.publication, revision, "teacher");
    if (!current()) return;
    if (restored) void teacherComposer.value?.reviewNewerRevision(restored);
    showFeedback({
      title: `已恢复教师确认版本 #${revision}`,
      detail: "当前状态：教师已确认 · 原来的当前版本仍保留在历史中",
      icon: "mdi-backup-restore",
    });
  } catch (error) {
    if (current() && isPublicationRevisionConflict(error)) {
      await store.refreshTeacherActionCenter({force: true});
      if (!current()) return;
      showFeedback({
        title: "没有恢复旧版本",
        detail: "当前内容已发生变化，请在待处理中心重新比较版本",
        color: "warning",
        icon: "mdi-alert-outline",
      });
    }
  } finally {
    if (current() && teacherActionBusyId.value === item.id) teacherActionBusyId.value = "";
  }
}

async function showPublishedMessage(publication, context = {}) {
  const shouldCertify = context.operation === "updated"
    && (context.confirmAfterSave ?? (certifyAfterEditPublicationId.value === publication.id));
  if (context.clearEditor !== false) {
    editingPublication.value = null;
    certifyAfterEditPublicationId.value = "";
  }

  if (shouldCertify) {
    const current = captureTeacherSession();
    try {
      const certified = await store.certify(publication);
      if (!current()) return;
      showFeedback({
        title: "修改已保存并通过教师确认",
        detail: `版本 ${certified.revision || publication.revision} · 待处理事项已完成`,
        icon: "mdi-file-check-outline",
      });
      if (context.clearEditor !== false && !editingPublication.value && !teacherComposer.value?.hasUnsavedChanges) {
        publicationResult.value = certified;
        publicationResultDialog.value = true;
      }
    } catch (error) {
      if (!current()) return;
      if (isPublicationRevisionConflict(error)) {
        await store.refreshTeacherLists();
        if (!current()) return;
        showFeedback({
          title: "修改已保存，但未完成确认",
          detail: "保存后内容又被其他设备修改，请在待处理中心检查最新版本",
          color: "warning",
          icon: "mdi-alert-outline",
        });
      } else {
        showFeedback({
          title: "修改已保存，但确认失败",
          detail: store.teacherError || "请刷新待处理中心后重试确认",
          color: "warning",
          icon: "mdi-alert-outline",
        });
      }
    }
    return;
  }

  showFeedback(teacherPublicationSaveFeedback(publication, context));
  if (publication.status === "PUBLISHED" && context.clearEditor !== false) {
    publicationResult.value = publication;
    publicationResultDialog.value = true;
  }
}

function inspectResultDelivery(publication) {
  publicationResultDialog.value = false;
  openNotificationDelivery(publication);
}

async function withdrawPublication(publication) {
  const current = captureTeacherSession();
  if (!await confirmAction({
    title: "撤回发布内容",
    message: `确定撤回“${publication.title || publication.content?.slice(0, 20) || "未命名草稿"}”吗？`,
    confirmText: "确认撤回",
    color: "warning",
  }) || !current()) return;
  try {
    await store.withdraw(publication);
    if (!current()) return;
    showFeedback({
      title: `${publication.type === "NOTICE" ? "通知" : "作业"}已撤回`,
      detail: "当前状态：不再向学生端和班笺展示",
      color: "info",
      icon: "mdi-undo-variant",
    });
  } catch (error) {
    if (current() && isPublicationRevisionConflict(error)) {
      await store.refreshTeacherLists();
      if (!current()) return;
      showFeedback({
        title: "没有撤回旧版本",
        detail: "内容已被其他设备修改，请核对最新发布记录",
        color: "warning",
        icon: "mdi-alert-outline",
      });
    }
  }
}

async function clonePublication(publication) {
  const current = captureTeacherSession();
  await store.clone(publication);
  if (!current()) return;
  showFeedback({
    title: publication.type === "ASSIGNMENT" ? "已复制为今天的新作业草稿" : "已复制为新通知草稿",
    detail: "当前状态：草稿",
    color: "info",
    icon: "mdi-content-copy",
  });
}

</script>

<style scoped>
.classworks-app-bar__brand {
  flex: 1 1 auto;
  min-width: 180px;
}

.classworks-app-bar__title {
  white-space: nowrap;
}

.classworks-mode-nav__content,
.classworks-mode-nav :deep(.v-btn__content) {
  align-items: center;
  display: inline-flex;
  gap: 8px;
}

.teacher-session-summary {
  align-items: center;
  display: flex;
  gap: 8px;
}
.teacher-session-summary__copy { min-width: 0; }
.teacher-session-summary__copy > div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.teacher-session-summary :deep(.v-btn) { min-height: 44px; padding-inline: 10px; }
.teacher-task-nav :deep(.v-btn--active),
.classworks-mode-nav :deep(.v-btn--active) { box-shadow: inset 0 -3px currentColor; }
.classworks-v2-page :deep(.v-btn:focus-visible),
.classworks-app-bar :deep(.v-btn:focus-visible) { outline: 2px solid currentColor; outline-offset: -3px; }

.teacher-task-nav {
  display: flex;
  width: 100%;
}

.teacher-task-nav :deep(.v-btn) {
  flex: 1 1 0;
  min-width: 0;
}

.classworks-v2-page--student { padding-top: 12px !important; }
.selection-summary {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  gap: 4px 12px;
  padding: 6px 12px;
  border-radius: 16px;
  background: rgb(var(--v-theme-surface));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  color: rgb(var(--v-theme-on-surface));
  margin-bottom: 10px;
}
.selection-summary__identity {
  text-align: left;
  min-height: 44px;
  overflow-wrap: anywhere;
}
.selection-summary__identity:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); }
.selection-summary__description { display: block; font-size: .8125rem; }
.selection-summary :deep(.v-btn) { min-height: 44px; }
@media (max-width: 800px) {
  .selection-summary { grid-template-columns: minmax(0, 1fr) auto; gap: 2px 4px; padding: 6px 8px; }
  .student-more { grid-area: 1 / 2; }
  .student-tomorrow { padding-inline: 8px; }
}
@media (max-width: 380px) {
  .student-tomorrow :deep(.v-btn__prepend) { display: none; }
  .student-tomorrow { padding-inline: 4px; }
}

.student-mobile-support {
  display: grid;
  gap: 10px;
  margin-top: 24px;
}

.student-mobile-context {
  display: grid;
  gap: 8px;
  margin-bottom: 4px;
}
.student-mobile-context:empty { display: none; }

.classworks-v2-page--student :deep(.subject-status--compact) {
  background: rgba(var(--v-theme-surface), 0.94);
}

.classworks-v2-page--student .student-empty-state {
  background: rgba(var(--v-theme-surface), 0.92);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  min-height: 0;
  padding: 20px 16px;
}

.classworks-v2-page--student .student-empty-state :deep(.v-empty-state__title) {
  line-height: 1.4;
}

.classworks-v2-page--student .student-empty-state :deep(.v-empty-state__text) {
  padding: 0;
}

@media (max-width: 460px) {
  .teacher-task-nav :deep(.v-btn) { padding-inline: 2px; font-size: .8125rem; }
  .teacher-session-summary { gap: 4px; }
}

@media (max-width: 720px) {
  .classworks-app-bar--with-nav .classworks-app-bar__brand {
    display: none;
  }

  .classworks-mode-nav {
    flex: 1 1 auto;
    margin-left: 0 !important;
    min-width: 0;
  }

  .classworks-mode-nav :deep(.v-btn) {
    flex: 1 1 0;
    min-width: 0 !important;
    padding-inline: 10px;
  }

  .classworks-app-bar__settings {
    flex: 0 0 auto;
    margin-left: 4px !important;
  }
}

@media (max-width: 460px) {
  .classworks-mode-nav__label {
    font-size: 0.75rem;
  }

  .classworks-mode-nav :deep(.v-btn__content) {
    gap: 4px;
  }

  .classworks-mode-nav :deep(.v-btn) {
    padding-inline: 2px;
  }

  .classworks-mode-nav :deep(.v-icon) {
    font-size: 18px;
  }
}
</style>

<style scoped>
.classworks-v2-page {
  max-width: 1500px;
}

.teacher-login-icon {
  top: 15px;
}

</style>
