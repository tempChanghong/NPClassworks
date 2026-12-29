<template>
  <v-app-bar
    v-if="mode !== 'screen' || !store.screenSession"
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
      <v-btn
        title="班级大屏"
        value="screen"
      >
        <v-icon icon="mdi-monitor-dashboard" />
        <span class="classworks-mode-nav__label">大屏</span>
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
      'classworks-v2-page--screen': mode === 'screen',
      'classworks-v2-page--student-mobile': mode === 'student' && isCompactStudent,
    }"
    fluid
  >
    <v-alert
      v-if="screenTemporarilyUnlocked"
      class="mb-4 screen-temporary-unlock"
      color="warning"
      icon="mdi-lock-open-outline"
      variant="tonal"
    >
      <div class="d-flex align-center flex-wrap ga-3">
        <div>
          <div class="font-weight-bold">
            大屏已临时退出 · 剩余 {{ screenUnlockRemainingLabel }}
          </div>
          <div class="text-caption">
            到时、刷新或手动返回后，会退出本机教师账号并返回大屏；定时噪声监测仍保持运行。
          </div>
        </div>
        <v-spacer />
        <v-btn
          color="warning"
          prepend-icon="mdi-monitor-lock"
          variant="flat"
          @click="returnToScreen"
        >
          立即返回大屏
        </v-btn>
      </div>
    </v-alert>
    <v-btn
      v-if="showOobeBack"
      class="mb-4"
      prepend-icon="mdi-arrow-left"
      variant="text"
      @click="returnToOobe"
    >
      返回选择使用方式
    </v-btn>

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

    <ScreenOobeChecklist
      v-else-if="screenOobePending && store.screenSession"
      :binding-id="store.screenSession.binding.id"
      :class-name="store.screenSession.binding.administrativeClass?.name"
      :screen-name="store.screenSession.binding.name"
      @complete="finishScreenOobe"
    />

    <template v-else-if="mode === 'student'">
      <div class="classworks-overview mb-6">
        <classroom-time-card
          v-if="!isCompactStudent"
          compact
        />
        <v-card
          class="selection-summary rounded-xl"
          color="primary"
          variant="tonal"
        >
          <v-card-text class="selection-summary__content">
            <div class="selection-summary__identity">
              <v-avatar
                v-if="!isCompactStudent"
                color="primary"
                size="48"
                variant="flat"
              >
                <v-icon icon="mdi-account-school" />
              </v-avatar>
              <div class="selection-summary__copy">
                <div class="selection-summary__title font-weight-bold">
                  {{ store.selectedClassName }}
                </div>
                <div class="selection-summary__description text-medium-emphasis">
                  {{ isCompactStudent ? mobileSelectionDescription : selectionDescription }}
                </div>
              </div>
            </div>
            <div class="selection-summary__actions">
              <template v-if="isCompactStudent">
                <v-btn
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
                    <v-divider />
                    <v-list-item
                      prepend-icon="mdi-tune-variant"
                      title="修改选班"
                      @click="runStudentTool('selection')"
                    />
                    <v-list-item
                      :disabled="store.feedLoading"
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
              </template>
              <template v-else>
                <HomeworkWeekButton :class-name="store.selectedClassName" />
                <HomeworkHolidayButton :class-name="store.selectedClassName" />
                <HomeworkTomorrowButton :class-name="store.selectedClassName" />
                <HomeworkCorrectionsButton :class-name="store.selectedClassName" />
                <HomeworkPrintButton
                  :class-name="store.selectedClassName"
                  :scope-label="selectionDescription"
                />
                <v-btn
                  prepend-icon="mdi-tune-variant"
                  variant="tonal"
                  @click="store.selectionDialog = true"
                >
                  修改选班
                </v-btn>
                <v-btn
                  :loading="store.feedLoading"
                  icon="mdi-refresh"
                  title="刷新"
                  variant="text"
                  @click="store.loadStudentFeed()"
                />
              </template>
            </div>
          </v-card-text>
        </v-card>
      </div>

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
        v-if="store.screenError"
        class="mb-5"
        closable
        type="warning"
        variant="tonal"
      >
        {{ store.screenError }}
      </v-alert>

      <v-alert
        v-if="store.studentError"
        class="mb-5"
        closable
        type="error"
        variant="tonal"
      >
        {{ store.studentError }}
      </v-alert>

      <v-alert
        v-if="store.studentRecovery"
        class="mb-4"
        type="warning"
        variant="tonal"
      >
        {{ store.studentRecovery }}
        <v-btn
          :loading="store.studentLoading"
          variant="text"
          @click="store.bootstrapStudent({promptForSelection: false})"
        >
          重新核对
        </v-btn>
      </v-alert>

      <v-skeleton-loader
        v-if="store.studentLoading && !store.studentFeedReadAt"
        type="article, article"
      />

      <template v-else-if="store.selectedWorkspaceIds.length">
        <BoardDateNavigator
          class="mb-4"
          :compact="isCompactStudent"
          :date="store.boardDate"
          @change="store.setBoardDate"
        />
        <v-alert
          v-if="store.feedLoadError && store.studentFeedReadAt"
          class="mb-4"
          type="warning"
          variant="tonal"
        >
          作业更新失败，当前显示 {{ new Date(store.studentFeedReadAt).toLocaleTimeString("zh-CN") }} 获取的内容。
          <v-btn
            :loading="store.feedLoading"
            variant="text"
            @click="store.loadStudentFeed()"
          >
            重试
          </v-btn>
        </v-alert>
        <HomeworkSubjectStatus v-if="!isCompactStudent" />
        <PreparationBoard v-if="!isCompactStudent" />
        <div
          v-if="isCompactStudent"
          class="student-mobile-context"
        >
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
          :headline="isCompactStudent ? undefined : '作业加载失败'"
          icon="mdi-cloud-alert-outline"
          :size="isCompactStudent ? 48 : undefined"
          :text="store.feedLoadError"
          :title="isCompactStudent ? '作业加载失败' : undefined"
        >
          <template #actions>
            <v-btn
              color="primary"
              prepend-icon="mdi-refresh"
              variant="tonal"
              @click="store.loadStudentFeed()"
            >
              重新加载
            </v-btn>
          </template>
        </v-empty-state>

        <OrganizedHomeworkFeed
          v-else-if="store.isFeedForCurrentDate && store.feed.length"
          :compact-controls="isCompactStudent"
          completion-enabled
          :load-details="store.loadStudentDetails"
          :publications="store.feed"
          @refresh="store.loadStudentFeed()"
        />

        <v-empty-state
          v-else-if="store.isFeedForCurrentDate && !store.feedLoading && !store.studentError"
          class="student-empty-state rounded-xl"
          :headline="isCompactStudent ? undefined : `${boardDateLabel}尚未录入作业`"
          icon="mdi-check-circle-outline"
          :size="isCompactStudent ? 48 : undefined"
          text="可以切换到前一天、后一天或选择其他日期查看"
          :title="isCompactStudent ? `${boardDateLabel}尚未录入作业` : undefined"
        />
        <div
          v-if="isCompactStudent"
          class="student-mobile-support"
        >
          <HomeworkSubjectStatus
            compact
            hide-when-attention
          />
        </div>
      </template>
    </template>

    <template v-else-if="mode === 'screen'">
      <ClassroomScreenView
        v-if="store.screenSession"
        :scheduled-display-blocked="screenOobePending || screenTemporarilyUnlocked || screenComposerDialog || trashOpen || historyDialog || classroomToolsDialog || screenExitDialog || publicationResultDialog || notificationDeliveryDialog || changePinDialog || store.selectionDialog"
        @trash="openTrash"
        @create="openScreenComposer()"
        @edit="openScreenComposer"
        @history="openHistory($event, 'screen')"
        @settings="openSettings('screen')"
        @tools="openClassroomTools()"
        @noise="openClassroomTools('noise')"
        @attendance="openClassroomTools('attendance')"
        @copy-board="copyScreenBoardToToday"
        @diagnostics="openScreenDiagnosticDialog"
        @exit="openScreenExitDialog"
      />
      <SchoolListFeedback
        v-if="!store.screenSession"
        :error="Boolean(schoolListError)"
        :message="schoolListMessage"
        @retry="retrySchools"
      />
      <ScreenAccountLogin
        v-if="!store.screenSession"
        :error="store.screenError"
        :loading="store.screenLoading"
        :schools="schoolListReady ? store.schools : []"
        @login="loginScreen"
      />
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
              {{ screenTemporarilyUnlocked ? "本次登录会在临时退出结束时退出。" : "登录状态默认在本设备保留 180 天。" }}连续输错时，请稍后再试。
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
        <v-card
          class="mb-6 rounded-xl"
          variant="tonal"
        >
          <v-card-text class="teacher-session-summary pa-4">
            <div class="teacher-session-summary__identity">
              <v-avatar
                :image="store.account.avatarUrl"
                color="primary"
              />
              <div class="teacher-session-summary__copy">
                <div class="font-weight-bold">
                  {{ store.account.name || store.account.username || store.account.email }}
                </div>
                <div class="text-caption">
                  已授权 {{ store.teacherWorkspaces.length }} 个教学空间
                </div>
              </div>
            </div>
            <v-spacer />
            <div class="teacher-session-summary__actions">
              <HomeworkHolidayButton teacher />
              <HomeworkTomorrowButton teacher />
              <v-menu>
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
            </div>
          </v-card-text>
        </v-card>

        <v-btn-toggle
          v-if="isCompactTeacher"
          v-model="teacherTask"
          class="teacher-task-nav mb-4"
          color="primary"
          mandatory
          variant="tonal"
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
              ref="teacherComposer"
              :confirm-after-save="certifyAfterEditPublicationId === editingPublication?.id"
              :editing-publication="editingPublication"
              @cancel="cancelTeacherEditor"
              @draft-blocked="showDraftProblem"
              @published="showPublishedMessage"
              @reload-latest="editingPublication = $event"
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
  />
  <ClassroomToolsDialog
    v-if="classroomToolsDialog"
    v-model="classroomToolsDialog"
    :initial-tool="classroomToolsInitialTool"
  />
  <HomeworkTrashDialog
    ref="trashDialog"
    :mode="mode"
    @visibility="trashOpen = $event"
    @deleted="closeDeletedEditor"
  />
  <screen-homework-dialog
    v-if="screenComposerDialog"
    v-model="screenComposerDialog"
    :publication="screenEditingPublication"
    @trash="openTrash"
    @saved="showScreenSavedMessage"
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
  >
    <v-card class="rounded-xl">
      <v-card-title class="pa-5 pb-2">
        修改个人 PIN
      </v-card-title>
      <v-card-text class="px-5">
        <v-text-field
          v-model="currentPin"
          label="当前 PIN"
          type="password"
          variant="outlined"
        />
        <v-text-field
          v-model="newPin"
          hint="4～8位数字"
          label="新 PIN"
          persistent-hint
          type="password"
          variant="outlined"
        />
      </v-card-text>
      <v-card-actions class="px-5 pb-5">
        <v-spacer />
        <v-btn @click="changePinDialog = false">
          取消
        </v-btn>
        <v-btn
          color="primary"
          :loading="changePinBusy"
          @click="changePin"
        >
          确认修改
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
  <v-dialog
    v-model="screenExitDialog"
    max-width="500"
  >
    <v-card class="rounded-xl">
      <v-card-title class="pa-5 pb-2">
        {{ screenProtectedAction === "diagnostics" ? "下载大屏本机诊断包" : "临时退出班级大屏" }}
      </v-card-title>
      <v-card-text class="px-5">
        <v-alert
          class="mb-4"
          type="info"
          variant="tonal"
        >
          {{ screenProtectedAction === "diagnostics"
            ? "输入本大屏 PIN 后，将下载这台一体机的脱敏运行记录与性能基线。"
            : "输入大屏 PIN 后，可临时使用“看作业”和“教师”页面，有效期为 15 分钟。" }}
        </v-alert>
        <v-text-field
          v-model="screenExitPin"
          autofocus
          :error-messages="screenExitError"
          label="本大屏 PIN"
          prepend-inner-icon="mdi-lock-outline"
          type="password"
          variant="outlined"
          @keyup.enter="performScreenProtectedAction"
        />
      </v-card-text>
      <v-card-actions class="px-5 pb-5">
        <v-spacer />
        <v-btn @click="screenExitDialog = false">
          取消
        </v-btn>
        <v-btn
          color="primary"
          :loading="screenExitBusy"
          @click="performScreenProtectedAction"
        >
          {{ screenProtectedAction === "diagnostics" ? "验证并下载" : "验证并退出" }}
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
import ScreenAccountLogin from "@/components/v2/ScreenAccountLogin.vue";
import ClassroomTimeCard from "@/components/v2/ClassroomTimeCard.vue";
import HomeworkTrashDialog from "@/components/v2/HomeworkTrashDialog.vue";
import ClassroomScreenView from "@/components/v2/ClassroomScreenView.vue";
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
import ScreenOobeChecklist from "@/components/v2/ScreenOobeChecklist.vue";
import {boardDateRelativeLabel} from "@/utils/boardDate";
import {useCurrentBoardDate} from "@/composables/useCurrentBoardDate";
import {todayActionCenter} from "@/utils/teacherActionCenter";
import {beginScreenTemporaryExit, endScreenTemporaryExit, readScreenTemporaryExit, screenExitState} from "@/utils/screenTemporaryExit";
import {
  screenHomeworkSaveFeedback,
  teacherPublicationSaveFeedback,
} from "@/utils/screenSaveFeedback";
import {isPublicationRevisionConflict} from "@/utils/publicationConflict";
import packageInfo from "../../../package.json";
import {createDiagnosticBundle, downloadDiagnosticBundle} from "@/utils/localDiagnostics";
import {getServerUrl} from "@/utils/socketClient";
import {confirmAction} from "@/utils/actionDialog";
import {schoolManagementEntryPath} from "@/utils/schoolManagementEntry.js";
import {
  CLASSWORKS_OOBE_VERSION,
  completeClassworksOobe,
  completeScreenOobe,
  isScreenOobeComplete,
  loadClassworksOobeState,
  rememberClassworksOobeRole,
  saveClassworksOobeState,
} from "@/utils/classworksOobe";

const ClassroomToolsDialog = defineAsyncComponent(() => import("@/components/v2/ClassroomToolsDialog.vue"));
const PublicationComposer = defineAsyncComponent(() => import("@/components/v2/PublicationComposer.vue"));
const TeacherPublicationManager = defineAsyncComponent(() => import("@/components/v2/TeacherPublicationManager.vue"));
const TeacherActionCenter = defineAsyncComponent(() => import("@/components/v2/TeacherActionCenter.vue"));
const ScreenHomeworkDialog = defineAsyncComponent(() => import("@/components/v2/ScreenHomeworkDialog.vue"));
const PublicationHistoryDialog = defineAsyncComponent(() => import("@/components/v2/PublicationHistoryDialog.vue"));
const NotificationDeliveryDialog = defineAsyncComponent(() => import("@/components/v2/NotificationDeliveryDialog.vue"));
const PublicationResultDialog = defineAsyncComponent(() => import("@/components/v2/PublicationResultDialog.vue"));

const store = useClassworksV2Store();
const {width: viewportWidth} = useDisplay();
const isCompactStudent = computed(() => viewportWidth.value <= 680);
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
  if (action === "refresh") void store.loadStudentFeed();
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
const screenOobePending = ref(false);
const snackbar = ref(false);
const snackbarText = ref("");
const snackbarDetail = ref("");
const snackbarColor = ref("success");
const snackbarIcon = ref("mdi-check-circle-outline");
const editingPublication = ref(null);
const certifyAfterEditPublicationId = ref("");
const teacherComposer = ref(null);
const teacherTask = ref("actions");
const teacherActionBusyId = ref("");
const loginSchoolId = ref("");
const loginUsername = ref("");
const loginPassword = ref("");
const localLoginBusy = ref(false);
const changePinDialog = ref(false);
const changePinBusy = ref(false);
const currentPin = ref("");
const newPin = ref("");
const trashDialog = ref(null);
const trashOpen = ref(false);
function openTrash(item) { trashDialog.value.open(item); }
function closeDeletedEditor(id) {
  if (screenEditingPublication.value?.id !== id) return;
  screenComposerDialog.value = false;
  screenEditingPublication.value = null;
}
const screenComposerDialog = ref(false);
const screenEditingPublication = ref(null);
const historyDialog = ref(false);
const historyPublication = ref(null);
const historyMode = ref("teacher");
const classroomToolsDialog = ref(false);
const classroomToolsInitialTool = ref("");
function openClassroomTools(tool = "") {
  classroomToolsInitialTool.value = tool;
  classroomToolsDialog.value = true;
}
const notificationDeliveryDialog = ref(false);
const deliveryPublication = ref(null);
const publicationResultDialog = ref(false);
const publicationResult = ref({});
const screenExitDialog = ref(false);
const screenExitPin = ref("");
const screenExitError = ref("");
const screenExitBusy = ref(false);
const screenProtectedAction = ref("exit");
const screenTemporarilyUnlocked = computed(() => screenExitState.value.unlocked);
const screenUnlockRemainingSeconds = computed(() => screenExitState.value.remainingSeconds);
const currentBoardDay = useCurrentBoardDate();
const todayTeacherActions = computed(() => todayActionCenter(store.teacherActionCenter, currentBoardDay.value));
const showTeacherRecords = computed(() => !isCompactTeacher.value || teacherTask.value === "records" ||
  (teacherTask.value === "actions" && !todayTeacherActions.value.summary.total));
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
  !screenOobePending.value &&
  (
    oobeState.value.completed ||
    store.isTeacherSignedIn ||
    store.selection.administrativeClassId ||
    store.screenSession
  ) &&
  (!store.screenSession || screenTemporarilyUnlocked.value),
));
const showOobeBack = computed(() => Boolean(
  appReady.value &&
  !oobeLanding.value &&
  !screenOobePending.value &&
  !store.screenSession &&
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
const boardDateLabel = computed(() => boardDateRelativeLabel(store.boardDate, currentBoardDay.value));
const screenUnlockRemainingLabel = computed(() => {
  const minutes = Math.floor(screenUnlockRemainingSeconds.value / 60);
  const seconds = screenUnlockRemainingSeconds.value % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
});

function beginOobeRole(role) {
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

function finishScreenOobe() {
  const bindingId = store.screenSession?.binding?.id;
  if (bindingId) completeScreenOobe(bindingId);
  finishRoleOobe("screen");
  screenOobePending.value = false;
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
  if (!editor) return true;
  if (editor.requestBusy || changePinBusy.value) {
    showFeedback({title: "请等待当前操作完成", color: "warning", icon: "mdi-file-clock-outline"});
    return false;
  }
  const version = store.teacherSessionVersion;
  const allowed = await editor.confirmLeave();
  if (disposed || editor !== teacherComposer.value || version !== store.teacherSessionVersion) return false;
  if (!allowed && editor.hasUnsavedChanges) teacherTask.value = "compose";
  return allowed;
}

onBeforeRouteLeave(confirmTeacherLeave);

async function requestModeChange(role) {
  if (role && role !== mode.value && await confirmTeacherLeave()) mode.value = role;
}

async function signOutTeacher() {
  if (await confirmTeacherLeave()) await store.signOutTeacher();
}

const activeRole = computed(() => appReady.value && !oobeLanding.value ? mode.value : "");
watch(activeRole, async (role, previous, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  store.stopRealtime();
  if (previous === "teacher") {
    loginPassword.value = "";
    store.clearTeacherSessionState();
  }
  if (role !== "student") store.selectionDialog = false;
  if (role === "screen" && screenTemporarilyUnlocked.value) endScreenTemporaryExit();
  const feed = store.setFeedAudience(role);
  if (!role) return;
  if (previous && route.query.mode && route.query.mode !== role) {
    const query = {...route.query};
    delete query.mode;
    void router.replace({path: "/", query});
  }
  const startup = role === "teacher" ? store.bootstrapTeacher() : feed;
  store.startRealtime({activeRole: () => activeRole.value, startup});
  await startup;
  if (!current || role !== "student" || screenTemporarilyUnlocked.value ||
    store.studentError || store.studentRecovery) return;
  if (!store.selection.administrativeClassId || !oobeState.value.completed) store.selectionDialog = true;
  else if (oobeState.value.roleHint !== "student") finishRoleOobe("student");
});

// These entry points used to get the school picker as a side effect of
// bootstrapping the student board. They need only the public school list.
const needsPublicSchools = computed(() => appReady.value && (oobeLanding.value ||
  (mode.value === "screen" && !store.screenSession) ||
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
watch(screenTemporarilyUnlocked, (unlocked) => {
  if (!unlocked && store.screenSession) {
    mode.value = "screen";
    store.selectionDialog = false;
  }
});
watch(() => store.screenSession, (session, previous) => {
  if (!appReady.value) return;
  if (session && mode.value !== "screen" && !screenTemporarilyUnlocked.value) mode.value = "screen";
  else if (session && !previous && mode.value === "screen" && !screenTemporarilyUnlocked.value) {
    // The operator can select screen mode before this browser has an authenticated binding.
    void store.setFeedAudience("screen");
  }
  if (session && !screenTemporarilyUnlocked.value) {
    oobeLanding.value = false;
    screenOobePending.value = !isScreenOobeComplete(session.binding.id);
  }
  if (!session && mode.value === "screen") mode.value = "student";
});
watch(() => store.account, (account) => {
  if (account && activeRole.value === "teacher") finishRoleOobe("teacher");
  if (!account) cancelTeacherEditor();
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
watch(() => store.selection.administrativeClassId, (administrativeClassId) => {
  if (administrativeClassId && mode.value === "student" && !screenTemporarilyUnlocked.value) {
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
onMounted(async () => {
  stopWatchingAccount = watchAccountSessionChange(({external, wasSignedIn}) => {
    if (external && wasSignedIn) {
      store.clearTeacherSessionState();
    }
  });
  // Resolve the screen lock first. A token can select a surface but only
  // bootstrapTeacher may restore an authenticated workspace.
  await store.bootstrapClassroomScreen({isCurrent: () => !disposed});
  if (disposed) return;
  const hasSelection = Boolean(store.selection.administrativeClassId);
  const forceOobe = route.query.oobe === "1";
  const state = oobeState.value;
  if (store.screenSession) {
    mode.value = screenTemporarilyUnlocked.value ? "student" : "screen";
    screenOobePending.value = forceOobe || !isScreenOobeComplete(store.screenSession.binding.id);
  } else if (forceOobe) {
    oobeState.value = saveClassworksOobeState({...state, completed: false});
    oobeLanding.value = true;
  } else if (["teacher", "student", "screen"].includes(route.query.mode)) {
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

onUnmounted(() => {
  disposed = true;
  stopWatchingAccount?.();
  store.stopRealtime();
});

function openScreenExitDialog() {
  screenProtectedAction.value = "exit";
  screenExitPin.value = "";
  screenExitError.value = "";
  screenExitDialog.value = true;
}

function openScreenDiagnosticDialog() {
  screenProtectedAction.value = "diagnostics";
  screenExitPin.value = "";
  screenExitError.value = "";
  screenExitDialog.value = true;
}

async function returnToScreen() {
  if (!await confirmTeacherLeave()) return;
  endScreenTemporaryExit();
  mode.value = "screen";
}

async function unlockScreenTemporarily() {
  if (!screenExitPin.value) {
    screenExitError.value = "请输入本大屏 PIN";
    return;
  }
  screenExitBusy.value = true;
  screenExitError.value = "";
  try {
    const context = readScreenTemporaryExit();
    await classworksV2Api.unlockClassroomScreen(screenExitPin.value);
    beginScreenTemporaryExit(context.token, context.server, context.epoch);
    screenExitDialog.value = false;
    screenExitPin.value = "";
    mode.value = "student";
    store.selectionDialog = false;
  } catch (error) {
    screenExitError.value = describeApiError(error, "PIN 验证失败");
  } finally {
    screenExitBusy.value = false;
  }
}

async function downloadScreenDiagnostics() {
  if (!screenExitPin.value) {
    screenExitError.value = "请输入本大屏 PIN";
    return;
  }
  screenExitBusy.value = true;
  screenExitError.value = "";
  try {
    await classworksV2Api.unlockClassroomScreen(screenExitPin.value);
    const bundle = await createDiagnosticBundle({
      app: {name: "NPClassworks", version: packageInfo.version, codename: packageInfo.codename, codenameZh: packageInfo.codenameZh},
      backendUrl: getServerUrl(),
      context: {
        page: "classroom-screen",
        screenState: {
          syncState: store.screenSyncState,
          online: store.screenNetworkOnline,
          realtimeConnected: store.screenRealtimeConnected,
          pendingUploads: store.screenPendingUploads.length,
          lastSyncedAt: store.screenLastSyncedAt,
          lastHeartbeatAt: store.screenHeartbeatAt,
          hasSession: Boolean(store.screenSession),
        },
      },
    });
    downloadDiagnosticBundle(bundle, `npclassworks-screen-diagnostics-${Date.now()}.json`);
    screenExitDialog.value = false;
    screenExitPin.value = "";
    showFeedback({
      title: "本机诊断包已下载",
      detail: "文件已脱敏，可交给部署或开发人员排查",
      color: "info",
      icon: "mdi-file-check-outline",
    });
  } catch (error) {
    screenExitError.value = describeApiError(error, "PIN 验证失败");
  } finally {
    screenExitBusy.value = false;
  }
}

function performScreenProtectedAction() {
  return screenProtectedAction.value === "diagnostics"
    ? downloadScreenDiagnostics()
    : unlockScreenTemporarily();
}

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

async function loginScreen(input) {
  if (!schoolListReady.value) return;
  const school = store.schools.find((item) => item.id === input.schoolId);
  if (!school) {
    store.screenError = "请选择学校";
    return;
  }
  try {
    await store.loginClassroomScreen({
      schoolCode: school.code,
      loginCode: input.loginCode,
      pin: input.pin,
    });
    mode.value = "screen";
    showFeedback({title: "大屏登录成功", detail: "本机以后会自动进入班级大屏"});
  } catch {
    // Store keeps the actionable server error visible in the login card.
  }
}

async function changePin() {
  if (changePinBusy.value || !await confirmTeacherLeave()) return;
  changePinBusy.value = true;
  store.teacherError = "";
  try {
    await classworksV2Api.changeLocalPin({
      currentPin: currentPin.value,
      newPin: newPin.value,
    });
    currentPin.value = "";
    newPin.value = "";
    changePinDialog.value = false;
    await store.signOutTeacher();
    showFeedback({title: "PIN 已修改", detail: "请使用新 PIN 重新登录"});
  } catch (error) {
    store.teacherError = describeApiError(error, "修改 PIN 失败");
  } finally {
    changePinBusy.value = false;
  }
}

function openScreenComposer(publication = null) {
  screenEditingPublication.value = publication;
  screenComposerDialog.value = true;
}

function showScreenSavedMessage(publication, context = {}) {
  screenEditingPublication.value = null;
  showFeedback(screenHomeworkSaveFeedback(publication, context));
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
  if (teacherComposer.value?.hasUnsavedChanges && editingPublication.value?.id === publication.id) {
    teacherTask.value = "compose";
    return;
  }
  // Only an in-place editor switch keeps the previous request and its receipt alive.
  if (!teacherComposer.value?.canSwitchDuringSave && !await confirmTeacherLeave()) return;
  editingPublication.value = publication;
  certifyAfterEditPublicationId.value = certifyAfterSave ? publication.id : "";
  teacherTask.value = "compose";
  await nextTick();
  teacherComposer.value?.$el?.scrollIntoView({behavior: "smooth", block: "start"});
  if (certifyAfterSave) {
    showFeedback({
      title: "已进入修改并确认流程",
      detail: "内容已载入编辑区；保存后系统会继续确认刚保存的新版本",
      color: "info",
      icon: "mdi-file-check-outline",
    });
  }
}

function cancelTeacherEditor() {
  editingPublication.value = null;
  certifyAfterEditPublicationId.value = "";
}

function handleHistoryChanged(publication) {
  const restored = publication.revision !== historyPublication.value?.revision;
  historyPublication.value = publication;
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

async function certifyPublication(publication) {
  try {
    const certified = await store.certify(publication);
    showFeedback({
      title: "当前版本已通过教师确认",
      detail: `版本 ${certified.revision} · 待处理事项已完成`,
      icon: "mdi-check-decagram-outline",
    });
  } catch (error) {
    if (isPublicationRevisionConflict(error)) {
      await store.refreshTeacherLists();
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
  teacherActionBusyId.value = item.id;
  try {
    const certified = await store.certify(item.publication);
    showFeedback({
      title: "当前版本已通过教师确认",
      detail: `版本 ${certified.revision} · 待处理事项已完成`,
      icon: "mdi-check-decagram-outline",
    });
  } catch (error) {
    if (isPublicationRevisionConflict(error)) {
      await store.refreshTeacherActionCenter({force: true});
      showFeedback({
        title: "没有确认旧版本",
        detail: "内容刚刚发生变化，请重新检查最新版本",
        color: "warning",
        icon: "mdi-alert-outline",
      });
    }
  } finally {
    teacherActionBusyId.value = "";
  }
}

async function restoreActionItem(item) {
  const revision = item.lastCertifiedRevision?.revision;
  if (!revision) return;
  if (!await confirmAction({
    title: "恢复教师确认版本",
    message: `将版本 #${revision} 恢复为当前内容。现有内容仍会保留在版本历史中。`,
    confirmText: "确认恢复",
    color: "warning",
  })) return;
  teacherActionBusyId.value = item.id;
  try {
    await store.restoreRevision(item.publication, revision, "teacher");
    showFeedback({
      title: `已恢复教师确认版本 #${revision}`,
      detail: "当前状态：教师已确认 · 原来的当前版本仍保留在历史中",
      icon: "mdi-backup-restore",
    });
  } catch (error) {
    if (isPublicationRevisionConflict(error)) {
      await store.refreshTeacherActionCenter({force: true});
      showFeedback({
        title: "没有恢复旧版本",
        detail: "当前内容已发生变化，请在待处理中心重新比较版本",
        color: "warning",
        icon: "mdi-alert-outline",
      });
    }
  } finally {
    teacherActionBusyId.value = "";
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
    try {
      const certified = await store.certify(publication);
      showFeedback({
        title: "修改已保存并通过教师确认",
        detail: `版本 ${certified.revision || publication.revision} · 待处理事项已完成`,
        icon: "mdi-file-check-outline",
      });
      publicationResult.value = certified;
      publicationResultDialog.value = context.clearEditor !== false;
    } catch (error) {
      if (isPublicationRevisionConflict(error)) {
        await store.refreshTeacherLists();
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
  if (!await confirmAction({
    title: "撤回发布内容",
    message: `确定撤回“${publication.title || publication.content.slice(0, 20)}”吗？`,
    confirmText: "确认撤回",
    color: "warning",
  })) return;
  try {
    await store.withdraw(publication);
    showFeedback({
      title: `${publication.type === "NOTICE" ? "通知" : "作业"}已撤回`,
      detail: "当前状态：不再向学生端和大屏展示",
      color: "info",
      icon: "mdi-undo-variant",
    });
  } catch (error) {
    if (isPublicationRevisionConflict(error)) {
      await store.refreshTeacherLists();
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
  await store.clone(publication);
  showFeedback({
    title: publication.type === "ASSIGNMENT" ? "已复制为今天的新作业草稿" : "已复制为新通知草稿",
    detail: "当前状态：草稿",
    color: "info",
    icon: "mdi-content-copy",
  });
}

async function copyScreenBoardToToday() {
  if (!await confirmAction({
    title: "复制到今天",
    message: `将${boardDateLabel.value}的作业复制到今天。当天已有的相同作业会自动跳过。`,
    confirmText: "开始复制",
  })) return;
  try {
    const result = await store.copyScreenBoardToToday();
    showFeedback({
      title: `已复制 ${result.createdCount} 项作业`,
      detail: `跳过 ${result.skippedCount} 项重复作业`,
      color: "warning",
      icon: "mdi-content-copy",
    });
  } catch {
    // 大屏错误提示已经给出可操作原因。
  }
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

.teacher-session-summary,
.teacher-session-summary__identity,
.teacher-session-summary__actions {
  align-items: center;
  display: flex;
}

.teacher-session-summary__identity {
  gap: 12px;
  min-width: 0;
}

.teacher-session-summary__copy {
  min-width: 150px;
}

.teacher-session-summary__actions {
  flex: 0 1 auto;
  flex-wrap: wrap;
  gap: 4px;
  justify-content: flex-end;
}

.teacher-task-nav {
  display: flex;
  width: 100%;
}

.teacher-task-nav :deep(.v-btn) {
  flex: 1 1 0;
  min-width: 0;
}

.classworks-overview {
  display: grid;
  gap: 16px;
  grid-template-columns: minmax(310px, 0.78fr) minmax(0, 1.72fr);
}

.selection-summary {
  min-height: 108px;
}

.selection-summary__content {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 24px;
  height: 100%;
  justify-content: space-between;
  min-height: 108px;
  padding: 18px 20px;
}

.selection-summary__identity,
.selection-summary__actions {
  align-items: center;
  display: flex;
}

.selection-summary__identity {
  flex: 1 1 230px;
  gap: 14px;
  min-width: 0;
}

.selection-summary__copy {
  min-width: 0;
}

.selection-summary__title {
  font-size: clamp(1.2rem, 0.45vw + 0.95rem, 1.55rem);
  line-height: 1.2;
}

.selection-summary__description {
  font-size: 0.875rem;
  line-height: 1.4;
  margin-top: 5px;
}

.selection-summary__actions {
  flex: 1 1 360px;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}

.student-mobile-support {
  display: grid;
  gap: 10px;
  margin-top: 24px;
}

.student-mobile-context {
  display: grid;
  gap: 8px;
  margin-bottom: 10px;
}

@media (max-width: 1050px) {
  .classworks-overview {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 680px) {
  .classworks-v2-page--student-mobile {
    padding-top: 12px !important;
  }

  .classworks-v2-page--student-mobile .classworks-overview {
    gap: 0;
    margin-bottom: 12px !important;
  }

  .classworks-v2-page--student-mobile .selection-summary {
    background: rgba(var(--v-theme-surface), 0.94);
    border: 1px solid rgba(var(--v-theme-primary), 0.24);
    min-height: 0;
  }

  .classworks-v2-page--student-mobile .selection-summary__content {
    align-items: center;
    flex-direction: row;
    flex-wrap: nowrap;
    gap: 8px;
    min-height: 0;
    padding: 10px 12px;
  }

  .classworks-v2-page--student-mobile .selection-summary__identity {
    flex: 1 1 auto;
  }

  .classworks-v2-page--student-mobile .selection-summary__title {
    font-size: 1rem;
    overflow-wrap: anywhere;
  }

  .classworks-v2-page--student-mobile .selection-summary__description {
    font-size: 0.75rem;
    margin-top: 2px;
    overflow-wrap: anywhere;
  }

  .classworks-v2-page--student-mobile .selection-summary__actions {
    flex: 0 0 auto;
    flex-wrap: nowrap;
    gap: 2px;
  }

  .classworks-v2-page--student-mobile .selection-summary__actions :deep(.v-btn) {
    min-height: 40px;
  }

  .classworks-v2-page--student-mobile :deep(.board-date-navigator) {
    background: rgba(var(--v-theme-surface), 0.94);
    margin-bottom: 10px !important;
  }

  .classworks-v2-page--student-mobile :deep(.subject-status--compact) {
    background: rgba(var(--v-theme-surface), 0.94);
  }

  .classworks-v2-page--student-mobile .student-empty-state {
    background: rgba(var(--v-theme-surface), 0.92);
    border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
    min-height: 0;
    padding: 20px 16px;
  }

  .classworks-v2-page--student-mobile .student-empty-state :deep(.v-empty-state__title) {
    line-height: 1.4;
  }

  .classworks-v2-page--student-mobile .student-empty-state :deep(.v-empty-state__text) {
    padding: 0;
  }

  .teacher-session-summary {
    align-items: stretch;
    flex-direction: column;
    gap: 12px;
  }

  .teacher-session-summary > :deep(.v-spacer) {
    display: none;
  }

  .teacher-session-summary__copy {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .teacher-session-summary__actions {
    justify-content: flex-start;
  }

  .selection-summary__content {
    align-items: stretch;
    flex-direction: column;
    gap: 16px;
  }

  .selection-summary__actions {
    justify-content: flex-start;
  }

  .selection-summary__identity,
  .selection-summary__actions {
    flex: 0 1 auto;
  }

  .classworks-v2-page--student-mobile .selection-summary__identity {
    flex: 1 1 auto;
  }

  .classworks-v2-page--student-mobile .selection-summary__actions {
    flex: 0 0 auto;
  }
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

.classworks-v2-page--screen {
  max-width: none;
  padding-left: clamp(10px, 1vw, 28px) !important;
  padding-right: clamp(10px, 1vw, 28px) !important;
  padding-top: clamp(10px, 1vh, 24px) !important;
}

.screen-temporary-unlock {
  position: sticky;
  top: 72px;
  z-index: 5;
}

.teacher-login-icon {
  top: 15px;
}

</style>
