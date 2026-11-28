<template>
  <v-app-bar
    color="surface"
    flat
  >
    <v-btn
      icon="mdi-arrow-left"
      title="返回教师工作台"
      @click="$router.push('/')"
    />
    <v-app-bar-title>
      <div class="font-weight-bold">
        {{ legacyAdminHeading ? '学校与教师配置' : '学校管理' }}
      </div>
      <div
        v-if="legacyAdminHeading"
        class="text-caption text-medium-emphasis"
      >
        组织导入、走班规则和教师教学空间分配
      </div>
    </v-app-bar-title>
  </v-app-bar>

  <v-container class="admin-page py-6">
    <v-alert
      v-if="errorMessage"
      class="mb-5"
      closable
      type="error"
      variant="tonal"
      @click:close="errorMessage = ''"
    >
      {{ errorMessage }}
    </v-alert>
    <v-alert
      v-if="successMessage"
      class="mb-5"
      closable
      type="success"
      variant="tonal"
      @click:close="successMessage = ''"
    >
      {{ successMessage }}
    </v-alert>

    <div
      v-if="!signedIn"
      class="mx-auto"
      style="max-width: 680px"
    >
      <v-card class="rounded-xl">
        <v-card-text class="pa-8">
          <v-icon
            class="d-block mx-auto mb-4"
            color="primary"
            icon="mdi-shield-account-outline"
            size="56"
          />
          <div class="text-h5 font-weight-bold mb-2 text-center">
            管理员登录
          </div>
          <div class="text-body-1 text-medium-emphasis mb-6 text-center">
            使用学校代码、管理员短账号和个人 PIN 登录。
          </div>
          <v-select
            v-model="loginSchoolCode"
            :items="publicSchoolOptions"
            item-title="title"
            item-value="value"
            label="学校"
            variant="outlined"
          />
          <v-text-field
            v-model.trim="loginUsername"
            autocomplete="username"
            label="管理员短账号"
            variant="outlined"
          />
          <v-text-field
            v-model="loginPassword"
            autocomplete="current-password"
            label="个人 PIN"
            type="password"
            variant="outlined"
            @keyup.enter="loginAdministrator"
          />
          <v-btn
            block
            color="primary"
            :loading="loginBusy"
            size="large"
            @click="loginAdministrator"
          >
            登录
          </v-btn>
          <template v-if="providers.length">
            <v-divider class="my-6" />
            <div class="d-flex justify-center flex-wrap ga-3">
              <v-btn
                v-for="provider in providers"
                :key="provider.id"
                :color="provider.brandColor || provider.color || 'primary'"
                variant="tonal"
                @click="openAdminOAuth(provider.id)"
              >
                使用 {{ provider.displayName || provider.name }} 登录
              </v-btn>
            </div>
          </template>
        </v-card-text>
      </v-card>

      <v-card
        v-if="legacyEnabled && localAuthStatus.bootstrapRequired"
        class="mt-5 rounded-xl"
        color="warning"
        variant="tonal"
      >
        <v-card-title class="pa-5 pb-2">
          首次部署：创建首位管理员
        </v-card-title>
        <v-card-text class="px-5 pb-5">
          <v-alert
            v-if="!localAuthStatus.bootstrapAvailable"
            class="mb-4"
            type="warning"
            variant="tonal"
          >
            后端未设置 BOOTSTRAP_SETUP_KEY，或首位管理员已创建。
          </v-alert>
          <v-text-field
            v-model.trim="setupSchoolCode"
            label="学校代码（之后不可随意修改）"
            placeholder="NEWFIRES-SCHOOL"
            variant="outlined"
          />
          <v-text-field
            v-model.trim="setupName"
            label="管理员姓名"
            variant="outlined"
          />
          <v-text-field
            v-model.trim="setupUsername"
            label="管理员短账号"
            placeholder="admin"
            variant="outlined"
          />
          <v-text-field
            v-model="setupPin"
            label="管理员 PIN（4～8位数字）"
            type="password"
            variant="outlined"
          />
          <v-text-field
            v-model="setupKey"
            label="服务器一次性初始化密钥"
            type="password"
            variant="outlined"
          />
          <v-btn
            :disabled="!localAuthStatus.bootstrapAvailable"
            :loading="loginBusy"
            color="warning"
            @click="createFirstAdministrator"
          >
            创建并登录
          </v-btn>
        </v-card-text>
      </v-card>
      <v-expansion-panels
        v-if="publicSchools.length && !localAuthStatus.bootstrapRequired"
        class="mt-5"
      >
        <v-expansion-panel>
          <v-expansion-panel-title>
            忘记 OWNER PIN？使用服务器恢复密钥
          </v-expansion-panel-title>
          <v-expansion-panel-text>
            <v-alert
              class="mb-4"
              type="warning"
              variant="tonal"
            >
              使用恢复密钥重设 OWNER PIN。重设后，该账号需要重新登录。
            </v-alert>
            <v-text-field
              v-model.trim="recoveryUsername"
              label="OWNER 短账号"
              variant="outlined"
            />
            <v-text-field
              v-model="recoveryPin"
              label="新 PIN"
              type="password"
              variant="outlined"
            />
            <v-text-field
              v-model="recoveryKey"
              label="服务器 BOOTSTRAP_SETUP_KEY"
              type="password"
              variant="outlined"
            />
            <v-btn
              :loading="loginBusy"
              color="warning"
              @click="recoverOwnerPin"
            >
              恢复 OWNER PIN
            </v-btn>
          </v-expansion-panel-text>
        </v-expansion-panel>
      </v-expansion-panels>
    </div>

    <template v-else>
      <v-card
        class="mb-5 rounded-xl"
        variant="tonal"
      >
        <v-card-text class="d-flex align-center ga-3">
          <v-avatar
            :image="profile?.avatarUrl"
            color="primary"
          />
          <div>
            <div class="font-weight-bold">
              {{ profile?.name || profile?.email }}
            </div>
            <div class="text-caption text-medium-emphasis">
              {{ adminAccessSummary }}
            </div>
          </div>
          <v-spacer />
          <v-btn
            prepend-icon="mdi-refresh"
            variant="text"
            @click="bootstrap"
          >
            刷新
          </v-btn>
        </v-card-text>
      </v-card>

      <AdminNavigationPanel
        v-if="showAdminScopePanel"
        v-model="guardedTab"
        v-model:school-id="guardedSchoolId"
        v-model:term-id="guardedTermId"
        class="admin-navigation-panel"
        :groups="adminNavigationGroups"
        :audit-navigation-pilot="auditNavigationPilot"
        :school-options="schoolOptions"
        :term-options="termOptions"
        :show-term="tab !== 'migration' && tab !== 'accounts'"
      />

      <v-card
        v-if="tab !== adminEntrySection && (adminNavigationItems.length || auditNavigationPilot)"
        class="admin-mobile-page-switcher mb-5 rounded-xl"
      >
        <v-select
          v-if="adminNavigationItems.length"
          :model-value="hiddenNavigationSections.includes(tab) ? null : guardedTab"
          density="comfortable"
          hide-details
          :items="adminNavigationItems"
          item-title="title"
          item-value="value"
          :label="auditNavigationPilot && tab === 'audit' ? '管理页面（当前：审计记录）' : '管理页面'"
          prepend-inner-icon="mdi-view-dashboard-outline"
          variant="outlined"
          @update:model-value="guardedTab = $event"
        />
        <AdminAuditCompatibility
          v-if="auditNavigationPilot"
          :active="tab === 'audit'"
          @open-audit="guardedTab = 'audit'"
        />
      </v-card>

      <v-alert
        v-if="tab === 'terms' && sectionPolicy && !sectionPolicyError && termOperation && !pageScopeIssue"
        class="mb-4"
        type="warning"
        variant="tonal"
      >
        <div>待核对：{{ termOperation.label }}（原学期编号 {{ termOperation.term }}）。请先核对原操作，再办理新的变更。</div>
        <v-btn
          variant="text"
          :disabled="termBusy"
          @click="checkOriginalTermOperation"
        >
          只读核对原操作
        </v-btn>
        <v-btn
          v-if="termCanRetry && !interceptSection && pageScope.termId === termOperation.term"
          variant="text"
          :disabled="termBusy"
          @click="retryOriginalTermStatus"
        >
          按原编号重试
        </v-btn>
        <v-btn
          v-else-if="termCanRetry && !interceptSection"
          variant="text"
          :disabled="termBusy"
          @click="replacePageScope(termOperation.school, termOperation.term)"
        >
          返回原学期核对
        </v-btn>
        <v-btn
          v-if="termObservedLegacy"
          variant="text"
          :disabled="termBusy"
          @click="finishLegacyTermCheck"
        >
          结束核对
        </v-btn>
      </v-alert>

      <section
        v-if="legacyEnabled && tab === adminEntrySection && sectionPolicy"
        aria-label="学校管理办理入口"
      >
        <v-card
          class="mb-4 rounded-xl"
          variant="outlined"
        >
          <v-card-text class="pa-5">
            <h1 class="text-h5 mb-3">
              学校管理办理入口
            </h1>
            <v-select
              v-if="schoolOptions.length"
              v-model="guardedSchoolId"
              :items="schoolOptions"
              item-title="title"
              item-value="value"
              label="学校"
              variant="outlined"
              hide-details
              class="mb-3"
            />
            <v-alert
              v-if="pageScopeIssue && !organizationWithoutSchool"
              type="info"
              variant="tonal"
            >
              {{ pageScopeIssue }}
            </v-alert>
            <template v-else>
              <div
                v-if="entryWebItems.length || auditNavigationPilot || landingTermOperation"
                class="d-flex flex-wrap ga-2"
              >
                <v-btn
                  v-for="item in entryWebItems"
                  :key="item.value"
                  variant="outlined"
                  :prepend-icon="item.icon"
                  @click="openEntrySection(item.value)"
                >
                  {{ item.title }}
                </v-btn>
                <v-btn
                  v-if="auditNavigationPilot && pageScopeSchool"
                  variant="outlined"
                  @click="openEntrySection('audit')"
                >
                  网页版兼容 · 审计记录
                </v-btn>
                <v-btn
                  v-if="landingTermOperation"
                  variant="outlined"
                  @click="openEntrySection('terms', landingTermOperation.term)"
                >
                  核对原学期操作
                </v-btn>
              </div>
              <p v-else>
                本站的常规学校管理已迁至 NPEduConsole。
              </p>
            </template>
          </v-card-text>
        </v-card>
        <AdminDesktopGuide
          v-if="sectionPolicy.overviewRelease"
          entry
          :checked-release="sectionPolicy.overviewRelease"
        />
        <v-btn
          variant="text"
          :to="{path: '/settings', query: {section: 'diagnostics'}}"
        >
          浏览器故障诊断
        </v-btn>
      </section>
      <v-window
        v-else-if="legacyEnabled && !interceptSection"
        v-model="guardedTab"
        :class="{'admin-content-with-navigation': showAdminScopePanel}"
        :touch="false"
      >
        <v-window-item value="overview">
          <v-alert
            v-if="adminMembershipsStatus === 'loaded' && !managerMemberships.length"
            type="warning"
            variant="tonal"
          >
            请先完成学校初始化或取得 OWNER/ADMIN 权限。
          </v-alert>
          <template v-else>
            <v-card class="mb-5 rounded-xl">
              <v-card-text class="pa-5">
                <v-row>
                  <v-col
                    cols="12"
                    md="6"
                  >
                    <v-select
                      v-model="guardedSchoolId"
                      :items="schoolOptions"
                      item-title="title"
                      item-value="value"
                      label="学校"
                      variant="outlined"
                    />
                  </v-col>
                  <v-col
                    cols="12"
                    md="6"
                  >
                    <v-select
                      v-model="guardedTermId"
                      :items="termOptions"
                      item-title="title"
                      item-value="value"
                      label="诊断学期"
                      variant="outlined"
                    />
                  </v-col>
                </v-row>
              </v-card-text>
            </v-card>
            <v-alert
              v-if="tab === 'overview' && (pageScopeIssue || !selectedTermId)"
              type="info"
              variant="tonal"
              role="status"
            >
              {{ pageScopeIssue || (selectedSchoolTerms.length ? '请选择要核对的诊断学期。' : '本校尚无学期，可从学期管理建立首个草稿。') }}
            </v-alert>
            <SchoolManagementOverview
              v-if="tab === 'overview' && !pageScopeIssue && pageScopeSchool && pageScopeTerm && selectedSchoolId === pageScopeSchool.id && selectedTermId === pageScopeTerm.id"
              :school-id="selectedSchoolId"
              :term-id="selectedTermId"
              @navigate="navigateOverviewTask"
            />
          </template>
        </v-window-item>
        <v-window-item value="organization">
          <v-alert
            v-if="activeExplicitScope && pageScopeIssue"
            type="warning"
            variant="tonal"
          >
            {{ pageScopeIssue }} {{ activeExplicitScope.schoolId }} {{ activeExplicitScope.termId }}
          </v-alert>
          <archived-organization-import
            v-else-if="selectedTerm?.status === 'ARCHIVED'"
            :key="`${selectedSchoolId}:${selectedTermId}`"
            :school-id="selectedSchoolId"
            :term-id="selectedTermId"
            @dirty="archivedOrganizationDirty = $event"
          />
          <v-card
            v-else
            class="rounded-xl"
          >
            <v-card-title class="d-flex align-center flex-wrap ga-2 pa-5">
              高级组织批量导入
              <v-spacer />
              <v-btn
                prepend-icon="mdi-file-document-outline"
                variant="tonal"
                @click="loadTemplate"
              >
                载入七班制模板
              </v-btn>
            </v-card-title>
            <v-card-text class="px-5 pb-5">
              <v-alert
                class="mb-4"
                type="info"
                variant="tonal"
              >
                批量导入年级、行政班和走班教学班。同代码数据会被更新；导入班级的授课规则和走班来源以文件内容为准。
              </v-alert>
              <v-alert
                class="mb-4"
                type="warning"
                variant="tonal"
              >
                七班制模板暂用“五班化学、六班生物、七班地理”表达每班各定一科且合计二理一文；这三个班的具体对应仍可能变化，正式导入前请按最终名单核对。
              </v-alert>
              <v-row>
                <v-col
                  cols="12"
                  md="6"
                >
                  <v-select
                    v-model="organizationAuthMode"
                    :items="authModeOptions"
                    item-title="title"
                    item-value="value"
                    label="教师登录方式"
                    variant="outlined"
                  />
                </v-col>
                <v-col
                  cols="12"
                  md="6"
                >
                  <v-switch
                    v-model="organizationAllowOAuth"
                    color="primary"
                    label="同时保留 OAuth 备用登录"
                  />
                </v-col>
              </v-row>
              <v-text-field
                v-if="organizationAuthMode === 'SHARED_PASSWORD'"
                v-model="organizationSharedPassword"
                class="mb-2"
                hint="至少 8 个字符；之后留空可保持现有密码"
                label="学校通用教师口令"
                persistent-hint
                type="password"
                variant="outlined"
              />
              <v-alert
                class="mb-4"
                :type="organizationAuthMode === 'SHARED_PASSWORD' ? 'warning' : 'success'"
                variant="tonal"
              >
                {{ authModeDescription }}
              </v-alert>
              <v-file-input
                accept="application/json,.json"
                class="mb-3"
                clearable
                label="从 JSON 文件载入"
                prepend-icon="mdi-upload-outline"
                variant="outlined"
                @update:model-value="loadOrganizationFile"
              />
              <v-textarea
                v-model="organizationText"
                auto-grow
                label="组织配置 JSON"
                max-rows="28"
                min-rows="14"
                spellcheck="false"
                variant="outlined"
              />
              <div class="d-flex flex-wrap ga-3 mt-3">
                <v-btn
                  :loading="organizationBusy"
                  prepend-icon="mdi-check-decagram-outline"
                  variant="tonal"
                  @click="validateOrganization"
                >
                  预检
                </v-btn>
                <v-btn
                  :disabled="!organizationReport?.valid"
                  :loading="organizationBusy"
                  color="primary"
                  prepend-icon="mdi-database-import-outline"
                  @click="commitOrganization"
                >
                  正式导入
                </v-btn>
              </div>

              <validation-report
                v-if="organizationReport"
                class="mt-5"
                :report="organizationReport"
              />
            </v-card-text>
          </v-card>
        </v-window-item>

        <v-window-item value="structure">
          <v-alert
            v-if="tab === 'structure' && pageScopeIssue"
            type="warning"
            variant="tonal"
            role="status"
          >
            {{ pageScopeIssue }} {{ pageScope.schoolId }} {{ pageScope.termId }}
          </v-alert>
          <v-alert
            v-else-if="adminMembershipsStatus === 'loaded' && !managerMemberships.length"
            type="warning"
            variant="tonal"
          >
            请先完成学校初始化或取得 OWNER/ADMIN 权限。
          </v-alert>
          <template v-else-if="tab === 'structure' && legacySectionReady">
            <v-card class="mb-5 rounded-xl">
              <v-card-text class="pa-5">
                <v-row>
                  <v-col
                    cols="12"
                    md="6"
                  >
                    <v-select
                      v-model="guardedSchoolId"
                      :items="schoolOptions"
                      item-title="title"
                      item-value="value"
                      label="学校"
                      variant="outlined"
                    />
                  </v-col>
                  <v-col
                    cols="12"
                    md="6"
                  >
                    <v-select
                      v-model="guardedTermId"
                      :items="termOptions"
                      item-title="title"
                      item-value="value"
                      label="学期"
                      variant="outlined"
                    />
                  </v-col>
                </v-row>
              </v-card-text>
            </v-card>
            <v-btn
              v-if="pageScope.teachingTarget"
              variant="text"
              @click="replacePageScope(selectedSchoolId, selectedTermId)"
            >
              查看本学期全部组织
            </v-btn>
            <AcademicStructureManager
              v-if="selectedSchoolId && selectedTermId && !pageScope.teachingTarget"
              :key="`${selectedSchoolId}:${selectedTermId}`"
              :school-id="selectedSchoolId"
              :term-id="selectedTermId"
              @dirty="structureDraftDirty = $event"
            />
            <TeachingRelationshipOverview
              v-if="selectedSchoolId && selectedTermId"
              :key="JSON.stringify([selectedSchoolId, selectedTermId, pageScope.teachingTarget])"
              class="mt-5"
              :school-id="selectedSchoolId"
              :term-id="selectedTermId"
              :target="pageScope.teachingTarget"
              @dirty="structureTeachingDirty = $event"
            />
          </template>
        </v-window-item>

        <v-window-item value="students">
          <ClassRosterManager
            v-if="tab === 'students' && legacySectionReady && selectedSchoolId && selectedTermId"
            :school-id="selectedSchoolId"
            :term-id="selectedTermId"
            @dirty="studentRosterDirty = $event"
          />
          <v-alert
            v-else
            type="info"
          >
            {{ pageScopeIssue || '请选择学校和学期，并确认具有 OWNER/ADMIN 权限。' }}
          </v-alert>
        </v-window-item>

        <v-window-item value="teachers">
          <v-alert
            v-if="tab === 'teachers' && pageScopeIssue"
            type="warning"
            variant="tonal"
            role="status"
          >
            {{ pageScopeIssue }} {{ pageScope.schoolId }} {{ pageScope.termId }}
          </v-alert>
          <v-alert
            v-else-if="tab === 'teachers' && legacySectionReady && pageScope.teachingTarget"
            type="info"
            variant="tonal"
          >
            <p>{{ pageScopeSchool.name }} · {{ pageScopeTerm.name }}</p>
            <p class="text-break">
              原空间编号 {{ pageScope.teachingTarget.space }} · 原教师编号 {{ pageScope.teachingTarget.teacher }}
              · 原科目编号 {{ pageScope.teachingTarget.subject }}
            </p>
            <p>旧服务请在原学校及学期核对该空间的教师名册，再明确选择办理对象。</p>
            <v-btn
              variant="text"
              @click="replacePageScope(selectedSchoolId, selectedTermId)"
            >
              查看本学期教师分配
            </v-btn>
          </v-alert>
          <template v-else-if="tab === 'teachers' && legacySectionReady">
            <v-card class="mb-5 rounded-xl">
              <v-card-text class="pa-5">
                <v-row>
                  <v-col
                    cols="12"
                    md="6"
                  >
                    <v-select
                      v-model="guardedSchoolId"
                      :items="schoolOptions"
                      item-title="title"
                      item-value="value"
                      label="学校"
                      variant="outlined"
                    />
                  </v-col>
                  <v-col
                    cols="12"
                    md="6"
                  >
                    <v-select
                      v-model="guardedTermId"
                      :items="termOptions"
                      item-title="title"
                      item-value="value"
                      label="学期"
                      variant="outlined"
                    />
                  </v-col>
                </v-row>
              </v-card-text>
            </v-card>

            <StaffResponsibilityManager
              v-if="selectedSchoolId && selectedTermId"
              :school-id="selectedSchoolId"
              :term-id="selectedTermId"
            />

            <AdminHomeworkQuickInputs :manager="homeworkSettingsManager" />

            <v-row>
              <v-col
                cols="12"
                lg="5"
              >
                <v-card class="rounded-xl">
                  <v-card-title class="pa-5">
                    分配教师
                  </v-card-title>
                  <v-card-text class="px-5 pb-5">
                    <v-switch
                      v-model="batchMode"
                      color="primary"
                      label="批量 JSON 模式"
                    />
                    <template v-if="batchMode">
                      <v-textarea
                        v-model="assignmentBatchText"
                        auto-grow
                        label="教师分配 JSON"
                        min-rows="10"
                        spellcheck="false"
                        variant="outlined"
                      />
                      <v-btn
                        class="mb-4"
                        size="small"
                        variant="text"
                        @click="fillAssignmentExample"
                      >
                        填入示例
                      </v-btn>
                    </template>
                    <template v-else>
                      <template v-if="selectedTeacherAuthMode === 'OAUTH_EMAIL'">
                        <v-text-field
                          v-model.trim="teacherEmail"
                          label="教师 OAuth 邮箱"
                          type="email"
                          variant="outlined"
                        />
                      </template>
                      <template v-else>
                        <v-text-field
                          v-model.trim="teacherUsername"
                          label="教师短账号"
                          placeholder="例如 wangls"
                          variant="outlined"
                        />
                        <v-text-field
                          v-model.trim="teacherName"
                          label="教师姓名"
                          placeholder="例如 王老师"
                          variant="outlined"
                        />
                        <v-text-field
                          v-if="selectedTeacherAuthMode === 'LOCAL_PIN'"
                          v-model="teacherPin"
                          hint="4～8位数字；再次导入同一短账号可重置 PIN"
                          label="个人 PIN"
                          persistent-hint
                          type="password"
                          variant="outlined"
                        />
                      </template>
                      <v-select
                        v-model="teacherRole"
                        :items="roleOptions"
                        item-title="title"
                        item-value="value"
                        label="角色"
                        variant="outlined"
                      />
                      <v-select
                        v-model="selectedWorkspaceCodes"
                        :items="workspaceOptions"
                        chips
                        closable-chips
                        item-title="title"
                        item-value="value"
                        label="行政班或走班教学班"
                        multiple
                        variant="outlined"
                      />
                    </template>
                    <v-alert
                      class="mb-4"
                      type="info"
                      variant="tonal"
                    >
                      {{ teacherAssignmentHelp }}
                    </v-alert>
                    <div class="d-flex ga-3">
                      <v-btn
                        :loading="assignmentBusy"
                        variant="tonal"
                        @click="previewAssignment"
                      >
                        预检
                      </v-btn>
                      <v-btn
                        :disabled="!assignmentReport?.valid || assignmentReport.imported"
                        :loading="assignmentBusy"
                        color="primary"
                        @click="commitAssignment"
                      >
                        确认分配
                      </v-btn>
                      <v-btn
                        v-if="teacherCredentials.length"
                        prepend-icon="mdi-download-outline"
                        variant="text"
                        @click="downloadTeacherCredentials"
                      >
                        另存本次教师分配凭据（CSV）
                      </v-btn>
                    </div>
                    <validation-report
                      v-if="assignmentReport"
                      class="mt-4"
                      :report="assignmentReport"
                    />
                  </v-card-text>
                </v-card>
              </v-col>

              <v-col
                cols="12"
                lg="7"
              >
                <v-card class="rounded-xl">
                  <v-card-title class="d-flex align-center pa-5">
                    当前教师名册
                    <v-spacer />
                    <v-btn
                      :loading="rosterBusy"
                      icon="mdi-refresh"
                      variant="text"
                      @click="loadRoster"
                    />
                  </v-card-title>
                  <v-card-text class="px-5 pb-2 pt-0">
                    <v-text-field
                      v-model.trim="rosterSearch"
                      clearable
                      hide-details
                      label="搜索班级、科目或教师"
                      prepend-inner-icon="mdi-magnify"
                      variant="outlined"
                    />
                  </v-card-text>
                  <v-list lines="three">
                    <template
                      v-for="workspace in filteredRosterWorkspaces"
                      :key="workspace.id"
                    >
                      <v-list-item
                        :subtitle="workspace.subject?.name || (workspace.type === 'ADMIN_CLASS' ? '行政班' : '走班教学班')"
                        :title="`${workspace.name} · ${workspace.code}`"
                      >
                        <div class="d-flex flex-wrap ga-2 mt-2">
                          <v-chip
                            v-for="member in workspace.members"
                            :key="member.accountId"
                            closable
                            color="success"
                            size="small"
                            variant="tonal"
                            @click:close="removeMember(workspace, member)"
                          >
                            {{ teacherAccountLabel(member.account) }} · {{ roleName(member.role) }}
                          </v-chip>
                          <v-chip
                            v-for="invite in workspace.pendingInvitations"
                            :key="invite.id"
                            closable
                            color="warning"
                            size="small"
                            variant="tonal"
                            @click:close="removeInvitation(workspace, invite)"
                          >
                            {{ invite.email }} · {{ roleName(invite.role) }} · 待首次登录
                          </v-chip>
                          <span
                            v-if="!workspace.members.length && !workspace.pendingInvitations.length"
                            class="text-caption text-medium-emphasis"
                          >尚未分配教师</span>
                        </div>
                      </v-list-item>
                      <v-divider />
                    </template>
                  </v-list>
                  <v-empty-state
                    v-if="!filteredRosterWorkspaces.length && !rosterBusy"
                    icon="mdi-account-search-outline"
                    :text="rosterSearch ? '没有符合搜索条件的教学空间或教师' : '当前学期还没有教师名册数据'"
                  />
                </v-card>
              </v-col>
            </v-row>
          </template>
        </v-window-item>

        <v-window-item value="accounts">
          <v-alert
            v-if="tab === 'accounts' && pageScopeIssue"
            type="warning"
            variant="tonal"
            role="status"
          >
            {{ pageScopeIssue }} {{ pageScope.schoolId }} {{ pageScope.accountId }}
          </v-alert>
          <v-alert
            v-if="accountWorkspace && pageScope.accountId"
            class="mb-4"
            type="info"
            variant="tonal"
          >
            <div>原账号编号：{{ pageScope.accountId }}</div>
            <div v-if="accountsLoaded && !originalAccount">
              该账号已不在本校账号名册。
            </div>
            <v-btn
              variant="text"
              @click="replacePageScope(selectedSchoolId, null)"
            >
              查看本校全部账号
            </v-btn>
          </v-alert>
          <AdminAccountPanel
            v-if="accountWorkspace"
            v-model:admin-name="newAdminName"
            v-model:admin-pin="newAdminPin"
            v-model:admin-role="newAdminRole"
            v-model:admin-username="newAdminUsername"
            v-model:school-id="guardedSchoolId"
            v-model:search="accountSearch"
            v-model:status-filter="accountStatusFilter"
            :accounts="visibleLocalAccounts"
            :account-summary="accountSummary"
            :admin-memberships-status="adminMembershipsStatus"
            :admin-role-options="adminRoleOptions"
            :busy="accountBusy"
            :can-manage-administrators="selectedSchool?.role === 'OWNER'"
            :allow-create="!pageScope.accountId"
            :has-manager-membership="Boolean(managerMemberships.length)"
            :has-recent-credentials="Boolean(recentCredentials.length)"
            :profile-id="profile?.id"
            :school-options="schoolOptions"
            :status-options="accountStatusOptions"
            @create-administrator="createAdministrator"
            @deactivate="deactivateAccount"
            @download-credentials="downloadRecentCredentials"
            @download-roster="downloadAccountRoster"
            @refresh="loadLocalAccounts"
            @reset-pin="resetAccountPin"
            @set-disabled="setAccountDisabled"
          />
        </v-window-item>

        <v-window-item value="screens">
          <v-alert
            v-if="!interceptSection && pageScopeIssue"
            type="warning"
            variant="tonal"
          >
            {{ adminMembershipsStatus === 'loaded' && !managerMemberships.length && !pageScope.screenTarget
              ? '请先完成学校初始化或取得 OWNER/ADMIN 权限。' : pageScopeIssue }}
          </v-alert>
          <template v-if="screenWorkspace">
            <v-card class="admin-screen-scope mb-4 rounded-xl">
              <v-card-text class="d-flex align-start ga-3 pa-4">
                <v-icon
                  color="primary"
                  icon="mdi-school-outline"
                  size="28"
                />
                <div>
                  <div class="font-weight-bold">
                    {{ selectedSchool?.school.name || '未选择学校' }} · {{ selectedTermName }}
                  </div>
                  <div class="text-body-2 text-medium-emphasis mt-1">
                    大屏绑定可按原班核对，调班目标为已启用学期的有效行政班。解除浏览器绑定只影响网页登录；原生设备配对请前往「大屏互联」。
                  </div>
                </div>
              </v-card-text>
            </v-card>

            <AdminScreenAccountPanel
              :accounts-visible="true"
              :administrative-class-options="administrativeClassOptions"
              :manager="screenManager"
              :target-screen-id="pageScope.screenTarget?.binding || ''"
              :target-class-id="pageScope.screenTarget?.classId || ''"
              :target-term-id="pageScope.screenTarget ? selectedTermId : ''"
              @clear-target="clearOverviewScreenTarget"
            />
            <div class="text-overline text-medium-emphasis mt-7 mb-2">
              全校作业设置
            </div>
            <AdminHomeworkQuickDeadlines :manager="homeworkSettingsManager" />
          </template>
        </v-window-item>

        <v-window-item :value="tab.startsWith('npep-') ? tab : 'npep-devices'">
          <NpepDeviceManager
            v-if="tab.startsWith('npep-') && npepSectionReady && (!pageScopeIssue || adminMembershipsStatus === 'loading')"
            v-show="!pageScopeIssue"
            :key="selectedSchoolId"
            :section="tab.slice(5)"
            :school-id="selectedSchoolId"
            :school-name="selectedSchool.school.name"
            :term-id="selectedTermId"
            :device-section-retired="sectionPolicy?.retired.includes('npep-devices') === true"
            @navigate="value => navigateAdminTab(`npep-${value}`)"
            @dirty="npepDirty = $event"
          />
          <v-alert
            v-if="!npepSectionReady || pageScopeIssue"
            type="info"
            variant="tonal"
          >
            {{ pageScopeIssue || '请选择具有 OWNER/ADMIN 权限的学校后管理 NPEP。' }}
          </v-alert>
        </v-window-item>

        <v-window-item value="migration">
          <template v-if="tab === 'migration'">
            <SchoolMigrationPanel
              v-if="legacySectionReady"
              :key="`${pageScope.schoolId}:${profile?.id}:${selectedSchool?.role}`"
              :school-id="pageScope.schoolId"
              @dirty="migrationDirty = $event"
              @access-lost="bootstrap"
            />
            <v-alert
              v-else-if="pageScopeIssue"
              type="warning"
              variant="tonal"
              role="status"
            >
              <div>{{ pageScopeIssue }}</div>
              <div
                v-if="pageScope.schoolId"
                class="text-break"
              >
                原学校编号：{{ pageScope.schoolId }}
              </div>
            </v-alert>
          </template>
        </v-window-item>

        <v-window-item value="audit">
          <v-alert
            v-if="tab === 'audit' && auditScopeUnavailable"
            class="mb-4"
            type="warning"
            variant="tonal"
          >
            {{ managerMemberships.length ? "原学校不可访问。请选择你有权限的学校以查看审计记录。" : "原学校不可访问。当前账号无可查看审计记录的学校。" }}
          </v-alert>
          <v-alert
            v-else-if="tab === 'audit' && !legacySectionReady && pageScopeIssue"
            class="mb-4"
            type="warning"
            variant="tonal"
          >
            {{ pageScopeIssue }}
          </v-alert>
          <template v-if="managerMemberships.length">
            <AdminDesktopGuide
              v-if="tab === 'audit' && legacySectionReady && auditNavigationPilot && selectedSchoolId && !continueWebAudit"
              :key="selectedSchoolId"
              @continue-web="continueAuditOnWeb"
            />
            <v-alert
              v-else-if="tab === 'audit' && legacySectionReady && !auditNavigationPilot && !continueWebAudit"
              class="mb-4"
              type="info"
              variant="tonal"
            >
              也可在 NPEduConsole 查看：登录并选择学校后，在左栏打开「审计记录」。网页版仍可办理查询。
              <v-btn
                class="ml-2"
                size="small"
                variant="text"
                @click="continueAuditOnWeb"
              >
                继续使用网页版
              </v-btn>
            </v-alert>
            <v-card class="mb-5 rounded-xl">
              <v-card-text class="pa-5">
                <v-select
                  v-model="guardedSchoolId"
                  :items="schoolOptions"
                  item-title="title"
                  item-value="value"
                  label="学校"
                  variant="outlined"
                />
              </v-card-text>
            </v-card>
            <div
              v-if="tab === 'audit' && legacySectionReady && selectedSchoolId"
              ref="auditResults"
              aria-label="网页版审计查询"
              role="region"
              tabindex="-1"
            >
              <AuditLogViewer
                :key="selectedSchoolId"
                :school-id="selectedSchoolId"
              />
            </div>
          </template>
        </v-window-item>

        <v-window-item value="terms">
          <v-alert
            v-if="tab === 'terms' && !canUseWebTerms()"
            type="warning"
            variant="tonal"
            role="status"
          >
            {{ pageScopeIssue }} {{ activeExplicitScope?.schoolId }} {{ activeExplicitScope?.termId }}
          </v-alert>
          <template v-if="canUseWebTerms()">
            <v-card class="mb-5 rounded-xl">
              <v-card-text class="pa-5">
                <v-select
                  v-model="guardedSchoolId"
                  :items="schoolOptions"
                  item-title="title"
                  item-value="value"
                  label="学校"
                  variant="outlined"
                />
              </v-card-text>
            </v-card>
            <v-row>
              <v-col
                cols="12"
                lg="5"
              >
                <v-card class="rounded-xl">
                  <v-card-title class="pa-5 pb-2">
                    建立下一学期
                  </v-card-title>
                  <v-card-text class="px-5 pb-5">
                    <v-select
                      :model-value="cloneSourceTermId"
                      :items="termOptions"
                      item-title="title"
                      item-value="value"
                      label="源学期"
                      variant="outlined"
                      @update:model-value="changeCloneSource"
                    />
                    <v-text-field
                      v-model.trim="cloneTermName"
                      label="新学期名称"
                      variant="outlined"
                    />
                    <v-row>
                      <v-col cols="6">
                        <v-text-field
                          v-model.number="cloneAcademicYear"
                          label="学年"
                          type="number"
                          variant="outlined"
                        />
                      </v-col>
                      <v-col cols="6">
                        <v-select
                          v-model="cloneSemester"
                          :items="[1, 2, 3]"
                          label="学期序号"
                          variant="outlined"
                        />
                      </v-col>
                    </v-row>
                    <v-row>
                      <v-col cols="6">
                        <v-text-field
                          v-model="cloneStartsAt"
                          label="开始日期"
                          type="date"
                          variant="outlined"
                        />
                      </v-col>
                      <v-col cols="6">
                        <v-text-field
                          v-model="cloneEndsAt"
                          label="结束日期"
                          type="date"
                          variant="outlined"
                        />
                      </v-col>
                    </v-row>
                    <div class="text-subtitle-2 mb-2">
                      继承内容
                    </div>
                    <v-switch
                      v-model="carryWorkspaceMembers"
                      color="primary"
                      density="compact"
                      hide-details
                      label="教师访问权限"
                    />
                    <v-switch
                      v-model="carryTeachingAssignments"
                      color="primary"
                      density="compact"
                      hide-details
                      label="任课关系"
                    />
                    <v-switch
                      v-model="carryLeaderships"
                      color="primary"
                      density="compact"
                      hide-details
                      label="年级组长与班主任职责"
                    />
                    <v-switch
                      v-model="carryPendingInvitations"
                      color="primary"
                      density="compact"
                      hide-details
                      label="未认领的 OAuth 邀请"
                    />
                    <v-alert
                      v-if="termTransitionPreview"
                      class="my-4"
                      type="info"
                      variant="tonal"
                    >
                      将复制 {{ termTransitionPreview.counts.grades }} 个年级、
                      {{ termTransitionPreview.counts.workspaces }} 个教学空间、
                      {{ termTransitionPreview.counts.teachingAssignments }} 条任课关系和
                      {{ termTransitionPreview.counts.gradeLeaderships + termTransitionPreview.counts.classLeaderships }} 条管理职责。
                      <div
                        v-for="warning in termTransitionPreview.warnings"
                        :key="warning"
                        class="mt-2"
                      >
                        {{ warning }}
                      </div>
                    </v-alert>
                    <v-btn
                      block
                      class="mb-2"
                      :loading="termBusy"
                      :disabled="!cloneSourceTermId || Boolean(termOperation)"
                      variant="tonal"
                      @click="previewTermTransition"
                    >
                      预检迁移内容
                    </v-btn>
                    <v-btn
                      block
                      color="primary"
                      :loading="termBusy"
                      :disabled="!cloneSourceTermId || Boolean(termOperation)"
                      @click="cloneTerm"
                    >
                      建立草稿学期
                    </v-btn>
                    <v-alert
                      class="mt-4"
                      type="info"
                      variant="tonal"
                    >
                      新学期先以草稿创建。确认班级和教师分配后再启用；启用时旧学期会自动归档。
                    </v-alert>
                  </v-card-text>
                </v-card>
              </v-col>
              <v-col
                cols="12"
                lg="7"
              >
                <v-card class="rounded-xl">
                  <v-card-title class="pa-5">
                    全部学期
                  </v-card-title>
                  <v-alert
                    v-if="!selectedSchoolTerms.length"
                    class="mx-5 mb-5"
                    type="info"
                    variant="tonal"
                  >
                    本校没有可复制的学期。已完成初始化的学校可在配套 Console 的「学期管理」建立空白草稿。
                  </v-alert>
                  <v-list lines="three">
                    <template
                      v-for="term in selectedSchoolTerms"
                      :key="term.id"
                    >
                      <v-list-item
                        :active="term.id === pageScope.termId"
                        :subtitle="`${term.academicYear} 学年 · 第 ${term.semester} 学期${term.startsAt ? ` · ${term.startsAt.slice(0, 10)}` : ''}`"
                        :title="term.name"
                      >
                        <template #prepend>
                          <v-chip
                            :color="termStatusColor(term.status)"
                            size="small"
                            variant="tonal"
                          >
                            {{ termStatusName(term.status) }}
                          </v-chip>
                        </template>
                        <template #append>
                          <div class="d-flex ga-1">
                            <v-btn
                              v-if="term.status !== 'ACTIVE'"
                              color="success"
                              size="small"
                              variant="text"
                              :disabled="termBusy || Boolean(termOperation)"
                              @click="prepareTermActivation(term)"
                            >
                              启用
                            </v-btn>
                            <v-btn
                              v-if="term.status !== 'DRAFT'"
                              size="small"
                              variant="text"
                              :disabled="termBusy || Boolean(termOperation)"
                              @click="changeTermStatus(term, 'DRAFT')"
                            >
                              转为草稿
                            </v-btn>
                            <v-btn
                              v-if="term.status !== 'ARCHIVED'"
                              color="warning"
                              size="small"
                              variant="text"
                              :disabled="termBusy || Boolean(termOperation)"
                              @click="changeTermStatus(term, 'ARCHIVED')"
                            >
                              归档
                            </v-btn>
                          </div>
                        </template>
                      </v-list-item>
                      <v-divider />
                    </template>
                  </v-list>
                </v-card>
              </v-col>
            </v-row>
            <v-dialog
              v-model="termActivationDialog"
              :persistent="termWriting"
              max-width="760"
            >
              <v-card class="rounded-xl">
                <v-card-title class="pa-5 pb-2">
                  启用 {{ activationReadiness?.term?.name || "学期" }}
                </v-card-title>
                <v-card-text class="px-5 pb-2">
                  <v-alert
                    :type="activationReadiness?.ready ? 'success' : 'warning'"
                    variant="tonal"
                  >
                    <template v-if="activationReadiness?.ready">
                      启用前检查已通过。当前启用学期将归档，学生端将立即切换。
                    </template>
                    <template v-else>
                      发现 {{ activationReadiness?.blockingDiagnostics?.length || 0 }} 个教务阻断。
                      {{ activationReadiness?.canForce ? '核对具体影响后，可明确选择强制启用。' : '请先处理阻断并重新检查。' }}
                    </template>
                  </v-alert>
                  <p
                    v-if="activationReadiness?.evidenceComplete === false"
                    class="mt-2 text-error"
                  >
                    大屏归属或原生授权依据不足，暂不能启用。
                  </p>
                  <v-list
                    v-if="activationReadiness?.blockingDiagnostics?.length"
                    class="my-3"
                    density="compact"
                  >
                    <v-list-item
                      v-for="(item, index) in activationReadiness.blockingDiagnostics"
                      :key="`${item.code}-${index}`"
                      prepend-icon="mdi-alert-circle"
                      :subtitle="item.consequence || item.code"
                      :title="item.message"
                    />
                  </v-list>
                  <v-divider class="my-4" />
                  <div class="text-body-2">
                    大屏迁移：可匹配 {{ activationReadiness?.mappedScreens || 0 }} 台，
                    无法匹配 {{ activationReadiness?.unmappedScreens?.length || 0 }} 台。
                  </div>
                  <v-switch
                    v-model="activationRebindScreens"
                    color="primary"
                    label="按行政班代码迁移大屏绑定"
                    :disabled="termBusy || Boolean(pendingTermStatus)"
                    @update:model-value="refreshTermActivation"
                  />
                  <div
                    v-if="activationReadiness?.screens?.length"
                    class="text-body-2 mb-2"
                  >
                    <div
                      v-for="row in activationReadiness.screens"
                      :key="row.bindingId"
                      class="mb-1"
                    >
                      {{ webTermScreen(row) }}
                    </div>
                  </div>
                  <v-switch
                    v-if="activationReadiness?.canForce && !activationReadiness.ready"
                    v-model="activationForce"
                    color="warning"
                    label="我已核对阻断及迁屏选项，强制启用"
                    :disabled="termBusy || Boolean(pendingTermStatus)"
                  />
                </v-card-text>
                <v-card-actions class="px-5 pb-5">
                  <v-spacer />
                  <v-btn
                    variant="text"
                    :disabled="termWriting"
                    @click="termActivationDialog = false"
                  >
                    取消
                  </v-btn>
                  <v-btn
                    color="success"
                    :disabled="Boolean(termOperation) || !activationReadiness || !activationReadiness.ready && (!activationReadiness.canForce || !activationForce)"
                    :loading="termBusy"
                    @click="activateTerm"
                  >
                    确认切换学期
                  </v-btn>
                </v-card-actions>
              </v-card>
            </v-dialog>
          </template>
        </v-window-item>
      </v-window>
      <section
        v-else-if="!legacyEnabled"
        aria-label="学校管理办理去向"
      >
        <p class="mb-3">
          学校管理请使用 Windows 管理端 NPEduConsole。
        </p>
        <p
          v-if="pageScopeIssue"
          class="mb-3"
        >
          {{ pageScopeIssue }}
        </p>
        <v-btn
          variant="outlined"
          :to="{path: schoolManagementEntryPath, query: {school: activeExplicitScope?.schoolId ?? undefined, term: activeExplicitScope?.termId ?? undefined}}"
        >
          查看 Windows 管理端获取方式
        </v-btn>
      </section>
      <section
        v-else
        :class="{'admin-content-with-navigation': showAdminScopePanel}"
        aria-label="学校管理办理去向"
      >
        <v-alert
          v-if="sectionPolicyError"
          type="warning"
          variant="tonal"
        >
          暂时无法核对本站的学校管理配置。
          <v-btn
            size="small"
            variant="text"
            @click="loadSectionPolicy"
          >
            重新核对
          </v-btn>
        </v-alert>
        <v-alert
          v-else-if="!sectionPolicy"
          type="info"
          variant="tonal"
          role="status"
        >
          正在核对本站的学校管理配置…
        </v-alert>
        <v-alert
          v-else-if="pageScopeIssue"
          type="warning"
          variant="tonal"
          role="status"
        >
          <div>{{ pageScopeIssue }}</div>
          <div
            v-if="pageScope.schoolId"
            class="text-break"
          >
            原学校编号：{{ pageScope.schoolId }}
          </div>
          <div
            v-if="pageScope.termId"
            class="text-break"
          >
            原学期编号：{{ pageScope.termId }}
          </div>
          <div
            v-if="pageScope.accountId"
            class="text-break"
          >
            原账号编号：{{ pageScope.accountId }}
          </div>
        </v-alert>
        <AdminDesktopGuide
          v-else
          :key="JSON.stringify([tab, pageScope])"
          :retired-section="tab"
          :school="pageScopeSchool"
          :term="pageScopeTerm"
          :original-term="Boolean(activeExplicitScope?.termId)"
          :account-id="pageScope.accountId || ''"
          :teaching-target="pageScope.teachingTarget || null"
          :screen-target="pageScope.screenTarget || null"
          :checked-release="retiredGuideRelease"
        />
      </section>
    </template>
    <AdminAccountUndoBar
      v-if="signedIn && tab === 'accounts' && undoOffer"
      :busy="undoBusy"
      :message="undoOffer.message"
      :remaining-seconds="remainingSeconds"
      @dismiss="clearUndo"
      @undo="undoAdminOperation"
    />
    <AdminUndoSnackbar
      v-else-if="tab !== 'accounts'"
      :busy="undoBusy"
      :offer="undoOffer"
      :remaining-seconds="remainingSeconds"
      @dismiss="clearUndo"
      @undo="undoAdminOperation"
    />
  </v-container>
</template>

<script setup>
import {adminBookmarkObjectId as objectId} from '@/utils/adminBookmark.js';
import {computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch} from "vue";
import {registerAppReloadBlocker} from "@/utils/appReloadProtection";
import {onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter} from "vue-router";
import {screenAccountAccessAllowed} from "@/utils/screenTemporaryExit";
import ValidationReport from "@/components/v2/ValidationReport.vue";
import AdminAccountUndoBar from "@/components/admin/AdminAccountUndoBar.vue";
import AdminUndoSnackbar from "@/components/admin/AdminUndoSnackbar.vue";
import AdminNavigationPanel from "@/components/admin/AdminNavigationPanel.vue";
import AdminScreenAccountPanel from "@/components/admin/AdminScreenAccountPanel.vue";
const NpepDeviceManager = defineAsyncComponent(() => import("@/components/admin/NpepDeviceManager.vue"));
const npepDirty = ref(false);
import {useScreenAccountManager} from "@/composables/admin/useScreenAccountManager";
import AdminHomeworkQuickInputs from "@/components/admin/AdminHomeworkQuickInputs.vue";
import AdminHomeworkQuickDeadlines from "@/components/admin/AdminHomeworkQuickDeadlines.vue";
import {useSchoolHomeworkSettings} from "@/composables/admin/useSchoolHomeworkSettings";
import {useAdminAccounts} from "@/composables/admin/useAdminAccounts";
import AdminAccountPanel from "@/components/admin/AdminAccountPanel.vue";
import AcademicStructureManager from "@/components/admin/AcademicStructureManager.vue";
import ClassRosterManager from "@/components/admin/ClassRosterManager.vue";
import TeachingRelationshipOverview from "@/components/admin/TeachingRelationshipOverview.vue";
import StaffResponsibilityManager from "@/components/admin/StaffResponsibilityManager.vue";
import SchoolManagementOverview from "@/components/admin/SchoolManagementOverview.vue";
import AuditLogViewer from "@/components/admin/AuditLogViewer.vue";
import AdminAuditCompatibility from "@/components/admin/AdminAuditCompatibility.vue";
import AdminDesktopGuide from "@/components/admin/AdminDesktopGuide.vue";
import {getAdminSectionPolicy, retireableAdminSections, setupAddresses} from "@/utils/consoleRelease.js";
import {adminEntrySection, adminScopeReturn, adminScopeReturnKey, readWebTermOperation, schoolManagementEntryPath,
  termOperationStorageKey} from "@/utils/schoolManagementEntry.js";
import {readLegacyOrganizationFile} from "@/utils/legacyOrganizationFile.js";
import {getServerUrl} from "@/utils/socketClient";
import SchoolMigrationPanel from "@/components/admin/SchoolMigrationPanel.vue";
import ArchivedOrganizationImport from "@/components/admin/ArchivedOrganizationImport.vue";
import {useTimedUndo} from "@/composables/useTimedUndo";
import {confirmAction} from "@/utils/actionDialog";
import {
  bootstrapSchoolAdministrator,
  classworksV2Api,
  describeApiError,
  getAccountTokens,
  getInstanceSetupStatus,
  getLocalAuthStatus,
  getOAuthProviders,
  loginWithSchoolAccount,
  recoverSchoolOwner,
  startOAuthLogin,
} from "@/utils/classworksV2Client";
const ADMIN_CONTEXT_KEY = "npclassworks-admin-context:v1";
const props = defineProps({legacyEnabled: Boolean});
const ADMIN_TABS = new Set([...retireableAdminSections, adminEntrySection]);
const studentRosterDirty = ref(false);
const migrationDirty = ref(false);
const continueWebAudit = ref(false);
const auditScopeUnavailable = ref(false);

function loadAdminContext() {
  try {
    return JSON.parse(localStorage.getItem(ADMIN_CONTEXT_KEY)) || {};
  } catch {
    return {};
  }
}

const route = useRoute();
const router = useRouter();
const savedAdminContext = loadAdminContext();
const signedIn = ref(Boolean(getAccountTokens().accessToken));
const returnedScope = takeAdminScopeReturn();
const explicitPageScope = ref(readPageScope(route.query) ?? returnedScope?.scope ?? null);
let requestedSchoolId = explicitPageScope.value?.schoolId ?? String(route.query.school || savedAdminContext.schoolId || "");
let requestedTermId = String(route.query.term || savedAdminContext.termId || "");

const providers = ref([]);
const publicSchools = ref([]);
const localAuthStatus = ref({bootstrapRequired: false, bootstrapAvailable: false});
const profile = ref(null);
const schoolMemberships = ref([]);
const adminMembershipsStatus = ref("idle");
function normalizeAdminSection(value) {
  return value === "npep" ? "npep-devices" : value === "npep-noise" ? "npep-study" : String(value || "");
}
const savedSection = savedAdminContext.tab === adminEntrySection ? "overview" : savedAdminContext.tab;
const entrySection = normalizeAdminSection(route.query.section || explicitPageScope.value?.section || returnedScope?.section || savedSection);
const tab = ref(ADMIN_TABS.has(entrySection)
  ? entrySection
  : "overview");
const errorMessage = ref("");
const successMessage = ref("");
const loginBusy = ref(false);
const loginSchoolCode = ref("");
const loginUsername = ref("");
const loginPassword = ref("");
const setupSchoolCode = ref("NEWFIRES-SCHOOL");
const setupName = ref("");
const setupUsername = ref("admin");
const setupPin = ref("");
const setupKey = ref("");
const recoveryUsername = ref("");
const recoveryPin = ref("");
const recoveryKey = ref("");

const organizationText = ref("");
const archivedOrganizationDirty = ref(false);
const organizationTextSnapshot = ref("");
const organizationReport = ref(null);
const organizationBusy = ref(false);
const organizationAuthMode = ref("LOCAL_PIN");
let organizationAuthSnapshot = "LOCAL_PIN:false";
const organizationAllowOAuth = ref(false);
const organizationSharedPassword = ref("");

const selectedSchoolId = ref("");
const selectedTermId = ref("");
function clearOverviewScreenTarget() {
  void replacePageScope(selectedSchoolId.value, selectedTermId.value);
}
const roster = ref(null);
const rosterBusy = ref(false);
const rosterSearch = ref("");
const teacherEmail = ref("");
const teacherUsername = ref("");
const teacherName = ref("");
const teacherPin = ref("");
const teacherRole = ref("TEACHER");
const selectedWorkspaceCodes = ref([]);
const batchMode = ref(false);
const assignmentBatchText = ref("");
const assignmentReport = ref(null);
const assignmentBusy = ref(false);
const teacherCredentials = ref([]);
let assignmentScope = 0;
let assignmentEdit = 0;
let rosterRead = 0;
const recentCredentials = ref([]);

const homeworkSettingsManager = useSchoolHomeworkSettings({selectedSchoolId, errorMessage, successMessage});
const {loadSchoolHomeworkSettings, homeworkSettingsSnapshot, homeworkSettingsValue, hasHomeworkSettingChanges} = homeworkSettingsManager;
const {undoOffer, undoBusy, remainingSeconds, offerUndo, executeUndo, clearUndo} = useTimedUndo();
const screenManager = useScreenAccountManager({selectedSchoolId, errorMessage, successMessage, offerUndo,
  canUse: () => screenWorkspace.value});
const {loadScreenAccounts, hasUnsavedChanges: screenHasUnsavedChanges, startDutyPolling, leaveScreenScope} = screenManager;

const allAdminNavigationGroups = [
  {
    label: "日常管理",
    items: [
      {title: "管理总览", value: "overview", icon: "mdi-view-dashboard-outline"},
      {title: "组织与班级", value: "structure", icon: "mdi-school-outline"},
      {title: "学生名单", value: "students", icon: "mdi-account-group-outline"},
      {title: "教师分配", value: "teachers", icon: "mdi-human-male-board"},
      {title: "大屏设备", value: "screens", icon: "mdi-monitor-dashboard"},
    ],
  },
  {
    label: "NPEP",
    items: [
      {title: "大屏互联", value: "npep-devices", icon: "mdi-link-variant"},
      {title: "自习监测", value: "npep-study", icon: "mdi-clock-outline"},
      {title: "自习座位表", value: "npep-seating", icon: "mdi-seat-outline"},
    ],
  },
  {
    label: "学校配置",
    items: [
      {title: "账号与管理员", value: "accounts", icon: "mdi-account-key-outline"},
      {title: "高级批量导入", value: "organization", icon: "mdi-file-import-outline"},
    ],
  },
  {
    label: "运维与安全",
    items: [
      {title: "服务器迁移", value: "migration", icon: "mdi-server-network"},
      {title: "审计记录", value: "audit", icon: "mdi-text-box-search-outline"},
      {title: "学期运维", value: "terms", icon: "mdi-calendar-sync-outline"},
    ],
  },
];
const sectionPolicy = ref(props.legacyEnabled ? null : {retired: retireableAdminSections, auditNavigationPilot: false});
const sectionPolicyError = ref(false);
const auditNavigationPilot = computed(() => sectionPolicy.value?.auditNavigationPilot === true && !sectionPolicy.value.retired.includes('audit'));
const auditResults = ref(null);
const sectionPolicyLifetime = new window.AbortController();
function shouldInterceptSection(section) {
  if (!props.legacyEnabled) return true;
  if (section === adminEntrySection) return !sectionPolicy.value;
  if (section === 'organization' && sectionPolicy.value && adminMembershipsStatus.value === 'loaded' &&
    managerMemberships.value.length === 0 && activeExplicitScope.value?.schoolId == null) return false;
  return retireableAdminSections.includes(section) && (!sectionPolicy.value || sectionPolicy.value.retired.includes(section));
}
const interceptSection = computed(() => shouldInterceptSection(tab.value));
const hiddenNavigationSections = computed(() => sectionPolicy.value
  ? [...sectionPolicy.value.retired.filter(section => section !== 'organization' || shouldInterceptSection(section)), ...(auditNavigationPilot.value ? ['audit'] : [])]
  : retireableAdminSections);
const retiredGuideRelease = computed(() => ({'npep-study': sectionPolicy.value?.studyRelease,
  organization: sectionPolicy.value?.organizationRelease, migration: sectionPolicy.value?.migrationRelease,
  terms: sectionPolicy.value?.termsRelease, accounts: sectionPolicy.value?.accountsRelease,
  structure: sectionPolicy.value?.structureRelease, teachers: sectionPolicy.value?.teachersRelease,
  screens: sectionPolicy.value?.screensRelease, 'npep-devices': sectionPolicy.value?.deviceConnectionsRelease,
  overview: sectionPolicy.value?.overviewRelease})[tab.value] ?? null);

function isPlainEntry(query) {
  return query.section === undefined && query.school === undefined && query.term === undefined;
}

async function loadSectionPolicy() {
  if (!props.legacyEnabled) return;
  sectionPolicyError.value = false;
  try {
    const policy = await getAdminSectionPolicy(setupAddresses(window.location.origin, getServerUrl()), sectionPolicyLifetime.signal,
      getInstanceSetupStatus, undefined, {requireLegacyOptIn: true});
    if (!sectionPolicyLifetime.signal.aborted) {
      if (policy.overviewRelease && isPlainEntry(route.query) && !returnedScope && !explicitPageScope.value) {
        tab.value = adminEntrySection;
        selectedTermId.value = selectedSchoolTerms.value.find(term => term.status === 'ACTIVE')?.id ?? '';
      }
      sectionPolicy.value = policy;
    }
  } catch {
    if (!sectionPolicyLifetime.signal.aborted) {
      sectionPolicy.value = null;
      sectionPolicyError.value = true;
    }
  }
}

async function continueAuditOnWeb() {
  continueWebAudit.value = true;
  await nextTick();
  auditResults.value?.focus();
}

const adminNavigationGroups = computed(() => allAdminNavigationGroups.map(group => ({
  ...group, items: group.items.filter(item => !hiddenNavigationSections.value.includes(item.value)),
})).filter(group => group.items.length));
const adminNavigationItems = computed(() => adminNavigationGroups.value.flatMap((group) => group.items.map((item) => ({
  ...item,
  title: `${group.label} · ${item.title}`,
}))));
const showAdminScopePanel = computed(() => props.legacyEnabled && tab.value !== adminEntrySection &&
  Boolean(adminNavigationItems.value.length || auditNavigationPilot.value || managerMemberships.value.length));
const legacyAdminHeading = computed(() => props.legacyEnabled && (!signedIn.value || tab.value !== adminEntrySection && !shouldInterceptSection(tab.value)));
const organizationWithoutSchool = computed(() => adminMembershipsStatus.value === 'loaded' && !managerMemberships.value.length &&
  !activeExplicitScope.value && !shouldInterceptSection('organization'));
const entryWebItems = computed(() => organizationWithoutSchool.value
  ? allAdminNavigationGroups.flatMap(group => group.items).filter(item => item.value === 'organization')
  : adminNavigationGroups.value.flatMap(group => group.items));
const termBusy = ref(false);
const termWriting = ref(false);
const cloneSourceTermId = ref("");
const cloneTermName = ref("");
const cloneAcademicYear = ref(new Date().getFullYear());
const cloneSemester = ref(1);
const cloneStartsAt = ref("");
const cloneEndsAt = ref("");
const carryWorkspaceMembers = ref(true);
const carryTeachingAssignments = ref(true);
const carryLeaderships = ref(true);
const carryPendingInvitations = ref(false);
const termTransitionPreview = ref(null);
const termActivationDialog = ref(false);
const activationReadiness = ref(null);
const activationForce = ref(false);
const activationRebindScreens = ref(true);
const termOperation = ref(null);
const pendingTermStatus = computed(() => termOperation.value?.kind === 'status' ? termOperation.value : null);
const termCanRetry = ref(false);
const termObservedLegacy = ref(false);
const termDraftBaseline = ref('');
let termStatusScope = 0;

const roleOptions = [
  {title: "教师", value: "TEACHER"},
  {title: "助教", value: "ASSISTANT"},
  {title: "只读查看", value: "VIEWER"},
];
const authModeOptions = [
  {title: "教师个人 PIN（推荐）", value: "LOCAL_PIN"},
  {title: "学校通用教师口令（极简）", value: "SHARED_PASSWORD"},
  {title: "OAuth 邮箱", value: "OAUTH_EMAIL"},
];
const publicSchoolOptions = computed(() => publicSchools.value.map((school) => ({
  title: school.name,
  value: school.code,
})));

const managerMemberships = computed(() => schoolMemberships.value.filter(
  (membership) => ["OWNER", "ADMIN"].includes(String(membership.role || "").toUpperCase()),
));
const adminAccessSummary = computed(() => {
  if (adminMembershipsStatus.value === "loading") return "正在核验学校管理权限";
  if (adminMembershipsStatus.value === "error") return "管理权限核验失败，请重试";
  return managerMemberships.value.length
    ? `管理 ${managerMemberships.value.length} 所学校`
    : "尚无学校管理员权限";
});
const schoolOptions = computed(() => managerMemberships.value.map((membership) => ({
  title: `${membership.school.name} · ${roleName(membership.role)}`,
  value: membership.school.id,
})));
const selectedSchool = computed(() => managerMemberships.value.find(
  (membership) => membership.school.id === selectedSchoolId.value,
));
const selectedTeacherAuthMode = computed(() => selectedSchool.value?.school.teacherAuthMode || "LOCAL_PIN");
const selectedSchoolTerms = computed(() => selectedSchool.value?.school.terms || []);
const selectedTerm = computed(() => selectedSchoolTerms.value.find((term) => term.id === selectedTermId.value));
const selectedTermName = computed(() => selectedSchoolTerms.value
  .find((term) => term.id === selectedTermId.value)?.name || "未选择学期");
const activeExplicitScope = computed(() => explicitPageScope.value?.section === tab.value ? explicitPageScope.value : null);
const sectionNeedsTerm = section => section === 'students' || section === 'npep-seating' || section === 'npep-study';
const sectionTracksTerm = section => sectionNeedsTerm(section) || ['overview', 'organization', 'terms', 'structure', 'teachers', 'screens'].includes(section);
const pageScope = computed(() => {
  const explicit = activeExplicitScope.value;
  if (explicit) return explicit;
  return {schoolId: selectedSchoolId.value, termId: sectionTracksTerm(tab.value) ? selectedTermId.value || null : null};
});
const pageScopeSchool = computed(() => managerMemberships.value.find(({school}) => school.id === pageScope.value.schoolId)?.school ?? null);
const pageScopeTerm = computed(() => {
  const termId = pageScope.value.termId ?? (sectionTracksTerm(tab.value) ? selectedTermId.value : null);
  return pageScopeSchool.value?.terms?.find(term => term.id === termId) ?? null;
});
const pageScopeIssue = computed(() => {
  if (adminMembershipsStatus.value === 'error') return '无法核验原学校权限，请重试刷新权限。';
  if (adminMembershipsStatus.value !== 'loaded') return tab.value === 'migration' ? '正在核验源学校…' : '正在核验原学校和学期…';
  if (tab.value === 'migration' && activeExplicitScope.value?.schoolId === '') return '这条旧链接未指明源学校。请选择需要迁出的学校。';
  if (tab.value === 'terms' && activeExplicitScope.value?.schoolId === '') return '这条旧链接未指明学校。请选择需要办理学期的学校。';
  if (tab.value === 'overview' && activeExplicitScope.value?.schoolId === '') return '总览书签未明确指定学校，请先选择有权限的学校。';
  if (tab.value === 'accounts' && activeExplicitScope.value?.schoolId === '') return '这条旧链接未明确指定学校，请选择有权限的学校。';
  if (tab.value === 'accounts' && activeExplicitScope.value?.accountId === '') return '原账号编号无效，请核对书签。';
  if (['structure', 'teachers'].includes(tab.value) && activeExplicitScope.value?.schoolId === '') return '原学校未明确指定，请选择有权限的学校。';
  if (tab.value === 'screens' && activeExplicitScope.value?.schoolId === '') return '旧链接未明确指定原学校。请先选择有权限的学校。';
  if (tab.value === 'screens' && pageScope.value.screenTarget && (!pageScope.value.termId ||
    pageScope.value.screenTarget.binding === '' || pageScope.value.screenTarget.classId === ''))
    return '原学期、班级或大屏绑定编号不完整，请核对书签。';
  if (['structure', 'teachers'].includes(tab.value) && pageScope.value.teachingTarget &&
    (!pageScope.value.termId || !pageScope.value.teachingTarget.space || !pageScope.value.teachingTarget.subject ||
      pageScope.value.teachingTarget.teacher === '' || tab.value === 'teachers' && !pageScope.value.teachingTarget.teacher))
    return '原教学空间、科目、教师或学期编号不完整，请核对书签。';
  if (!pageScopeSchool.value) return activeExplicitScope.value ? '原学校不可访问，或书签未明确指定原学校。' : '请选择有权限的学校。';
  if (pageScope.value.termId !== null && !pageScopeTerm.value) return '原学期不存在或不可访问，请核对书签中的学期。';
  if (tab.value === 'students' && !pageScopeTerm.value) return '请选择原学校中要办理名单的学期。';
  if (sectionNeedsTerm(tab.value) && !pageScopeTerm.value) return '原学校没有可核对的自习学期。';
  return '';
});
const legacySectionReady = computed(() => Boolean(sectionPolicy.value && !interceptSection.value && pageScopeSchool.value &&
  selectedSchoolId.value === pageScopeSchool.value.id &&
  (pageScope.value.termId === null || pageScopeTerm.value?.id === selectedTermId.value)));
const screenWorkspace = computed(() => tab.value === 'screens' && signedIn.value && legacySectionReady.value && !pageScopeIssue.value);
const npepSectionReady = computed(() => Boolean(selectedSchool.value && selectedSchoolId.value === pageScopeSchool.value?.id &&
  (pageScope.value.termId === null || pageScopeTerm.value?.id === selectedTermId.value)));
const accountWorkspace = computed(() => tab.value === 'accounts' && !interceptSection.value && !pageScopeIssue.value &&
  signedIn.value && Boolean(pageScopeSchool.value && selectedSchoolId.value === pageScopeSchool.value.id));
const {
  localAccounts,
  accountsLoaded,
  accountBusy,
  accountSearch,
  accountStatusFilter,
  newAdminUsername,
  newAdminName,
  newAdminPin,
  newAdminRole,
  accountStatusOptions,
  adminRoleOptions,
  filteredLocalAccounts,
  loadLocalAccounts,
  createAdministrator,
  resetAccountPin,
  setAccountDisabled,
  deactivateAccount,
  accountSummary,
} = useAdminAccounts({selectedSchoolId, selectedSchool, active: accountWorkspace, errorMessage, successMessage,
  recentCredentials, roleName, offerUndo, bootstrap, loadRoster});
const originalAccount = computed(() => localAccounts.value.find(row => row.id === pageScope.value.accountId));
const visibleLocalAccounts = computed(() => pageScope.value.accountId ? [originalAccount.value].filter(Boolean) : filteredLocalAccounts.value);
const authModeDescription = computed(() => ({
  LOCAL_PIN: "每位教师使用短账号和个人 PIN。",
  SHARED_PASSWORD: "极简方案：每位教师仍有短账号，但全校共用一个口令。口令泄露后可冒用任意教师，请定期更换。",
  OAUTH_EMAIL: "使用邮箱预分配与 OAuth 登录，适合已有统一身份系统的学校。",
}[organizationAuthMode.value]));
const teacherAssignmentHelp = computed(() => selectedTeacherAuthMode.value === "OAUTH_EMAIL"
  ? "教师尚未登录也可以分配；其首次使用相同邮箱 OAuth 登录后会自动获得这些班级。"
  : selectedTeacherAuthMode.value === "SHARED_PASSWORD"
    ? "系统会立即创建教师短账号；教师使用学校通用口令登录。"
    : "网页版会为已有短账号重设填写的 PIN。若只需交付新教师的初始 PIN，可在 NPEduConsole 的「批量导入与分配」结果页另存 CSV。");
const termOptions = computed(() => (selectedSchool.value?.school.terms || []).map((term) => ({
  title: `${term.name} · ${termStatusName(term.status)}`,
  value: term.id,
})));
const workspaceOptions = computed(() => (roster.value?.workspaces || []).map((workspace) => ({
  title: `${workspace.name} · ${workspace.code}${workspace.subject ? ` · ${workspace.subject.name}` : ""}`,
  value: workspace.code,
})));
const administrativeClassOptions = computed(() => (roster.value?.workspaces || [])
  .filter((workspace) => workspace.type === "ADMIN_CLASS")
  .map((workspace) => ({title: `${workspace.name} · ${workspace.code}`, value: workspace.id})));
const filteredRosterWorkspaces = computed(() => {
  const keyword = rosterSearch.value.toLowerCase();
  return (roster.value?.workspaces || []).filter((workspace) => !keyword || [
    workspace.name,
    workspace.code,
    workspace.subject?.name,
    ...workspace.members.flatMap((member) => [
      member.account?.name,
      member.account?.localUsername,
      member.account?.email,
    ]),
    ...workspace.pendingInvitations.map((invitation) => invitation.email),
  ].filter(Boolean).some((value) => String(value).toLowerCase().includes(keyword)));
});
const structureDraftDirty = ref(false), structureTeachingDirty = ref(false);
function sectionHasUnsavedChanges(keepHomeworkSettings = false) {
  if (tab.value === "students") return studentRosterDirty.value;
  if (tab.value === "migration") return migrationDirty.value;
  if (tab.value === 'structure') return structureDraftDirty.value || structureTeachingDirty.value;
  if (tab.value === 'terms') return termWriting.value || termActivationDialog.value ||
    Boolean(termDraftBaseline.value && termDraftBaseline.value !== termDraftSignature());
  if (tab.value.startsWith("npep-") && npepDirty.value) return true;
  // Quick settings are shared by the screen and teacher panels, and stay editable during saving.
  if (!keepHomeworkSettings && homeworkSettingsSnapshot.value && homeworkSettingsValue() !== homeworkSettingsSnapshot.value) return true;
  if (tab.value === "organization") return archivedOrganizationDirty.value || organizationText.value !== organizationTextSnapshot.value ||
    `${organizationAuthMode.value}:${organizationAllowOAuth.value}` !== organizationAuthSnapshot || Boolean(organizationSharedPassword.value);
  if (tab.value === "teachers") {
    return (!keepHomeworkSettings && hasHomeworkSettingChanges("quickInputs")) || Boolean(
      teacherEmail.value || teacherUsername.value || teacherName.value || teacherPin.value ||
      selectedWorkspaceCodes.value.length || assignmentBatchText.value.trim()
    );
  }
  if (tab.value === "accounts") {
    return Boolean(newAdminUsername.value || newAdminName.value || newAdminPin.value);
  }
  if (tab.value === "screens") return screenHasUnsavedChanges.value || (!keepHomeworkSettings && hasHomeworkSettingChanges("quickDeadlines"));
  return false;
}
const currentSectionHasUnsavedChanges = computed(() => sectionHasUnsavedChanges());

async function confirmDiscardCurrentSection(keepHomeworkSettings = false) {
  if (tab.value === 'terms' && termWriting.value) {
    errorMessage.value = '正在提交学期操作，请等结果返回后再切换。';
    return false;
  }
  return !sectionHasUnsavedChanges(keepHomeworkSettings) || await confirmAction({
    title: "放弃未保存的修改？",
    message: tab.value === 'migration'
      ? '离开会清除此页输入的口令和 PIN。正在进行的验证或下载将关闭，源服务器可能已生成迁移包。'
      : '当前页面有尚未保存的内容。离开后，这些修改不会保留。',
    confirmText: "放弃并离开",
    color: "warning",
  });
}
const releaseReloadProtection = registerAppReloadBlocker(() => currentSectionHasUnsavedChanges.value
  && "学校管理页面有未保存的更改，请先保存或取消编辑，再刷新。");
onUnmounted(releaseReloadProtection);

function sharesNpepManager(section) {
  return tab.value.startsWith('npep-') && section.startsWith('npep-') &&
    !interceptSection.value && !shouldInterceptSection(section) && npepSectionReady.value;
}

async function navigateAdminTab(value, discardConfirmed = false) {
  value = normalizeAdminSection(value);
  if (!ADMIN_TABS.has(String(value)) || value === tab.value) return true;
  const keepHomeworkSettings = ['screens', 'teachers'].includes(tab.value) && ['screens', 'teachers'].includes(value) &&
    !interceptSection.value && !shouldInterceptSection(value);
  // Both live panels keep the same school-wide homework draft and pending write.
  if (!discardConfirmed && !sharesNpepManager(value) && !await confirmDiscardCurrentSection(keepHomeworkSettings)) return false;
  if (explicitPageScope.value?.section !== value) explicitPageScope.value = null;
  tab.value = value;
  return true;
}

function openEntrySection(section, pendingTerm) {
  if (pageScopeIssue.value && !organizationWithoutSchool.value) return;
  const school = pageScopeSchool.value?.id;
  const term = pendingTerm ?? (sectionTracksTerm(section) || section === 'students' ? selectedTermId.value : '');
  void router.push({query: {section, school, ...(term && {term})}});
}

async function navigateOverviewTask(section, item) {
  const exact = section === 'structure' || section === 'teachers' && item?.code === 'TEACHER_ACCESS_MISSING' && item.accountId;
  if (exact && item?.subjectId && (item.workspaceId || item.administrativeClassId) && selectedSchoolId.value && selectedTermId.value) {
    await router.push({query: {section, school: selectedSchoolId.value, term: selectedTermId.value,
      space: item.workspaceId ?? item.administrativeClassId, subject: item.subjectId, teacher: item.accountId ?? undefined}});
    return;
  }
  await navigateAdminTab(section);
}

const guardedTab = computed({
  get: () => tab.value,
  set: (value) => void navigateAdminTab(value),
});
const guardedSchoolId = computed({
  get: () => selectedSchoolId.value,
  set: async (value) => {
    if (value === selectedSchoolId.value) return;
    if (isScopedAdminSection(tab.value)) {
      await replacePageScope(value, null);
      return;
    }
    if (!await confirmDiscardCurrentSection()) return;
    selectedSchoolId.value = value;
  },
});
const guardedTermId = computed({
  get: () => selectedTermId.value,
  set: async (value) => {
    if (value === selectedTermId.value) return;
    if (isScopedAdminSection(tab.value)) {
      await replacePageScope(selectedSchoolId.value, value);
      return;
    }
    if (!await confirmDiscardCurrentSection()) return;
    selectedTermId.value = value;
  },
});
function roleName(role) {
  return {OWNER: "所有者", ADMIN: "管理员", MANAGER: "管理", TEACHER: "教师", ASSISTANT: "助教", VIEWER: "只读"}[role] || role;
}

function teacherAccountLabel(account) {
  const name = account?.name || account?.email || account?.localUsername || "未命名教师";
  return account?.localUsername && account.localUsername !== name
    ? `${name} · @${account.localUsername}`
    : name;
}

function validationFromError(error) {
  return error?.response?.data?.data || null;
}

function takeAdminScopeReturn() {
  try {
    const intent = adminScopeReturn();
    sessionStorage.removeItem(adminScopeReturnKey);
    if (signedIn.value && !route.query.section && intent) {
      const section = intent.section ?? 'audit';
      if (isScopedAdminSection(section))
        return {section, scope: readPageScope({section, school: intent.schoolId ?? undefined, term: intent.termId ?? undefined,
          account: intent.accountId ?? undefined, space: intent.teachingTarget?.space, subject: intent.teachingTarget?.subject,
          teacher: intent.teachingTarget?.teacher ?? undefined,
          screen: intent.screenTarget?.binding ?? undefined, classId: intent.screenTarget?.classId ?? undefined})};
    }
  } catch {
    // An unavailable session store does not change the login flow.
  }
  return null;
}

function isScopedAdminSection(section) {
  return section === adminEntrySection || retireableAdminSections.includes(section);
}

function readPageScope({section, school, term, account, space, subject, teacher, screen, classId}) {
  if (section === undefined && (school !== undefined || term !== undefined)) section = 'overview';
  section = normalizeAdminSection(section);
  const id = value => value === undefined ? null : typeof value === 'string' ? value : '';
  const targetedTeaching = space !== undefined || subject !== undefined || teacher !== undefined;
  if (section === 'overview' && (school !== undefined || term !== undefined))
    return {section, schoolId: id(school) ?? '', termId: id(term)};
  if (section === adminEntrySection && school !== undefined)
    return {section, schoolId: id(school), termId: null};
  if (section === 'screens' && (school !== undefined || term !== undefined || screen !== undefined || classId !== undefined)) {
    const screenTarget = screen === undefined && classId === undefined ? null : {
      binding: screen === undefined ? null : objectId(screen), classId: classId === undefined ? null : objectId(classId),
    };
    return {section, schoolId: id(school) ?? '', termId: id(term), screenTarget};
  }
  if (['structure', 'teachers'].includes(section) && (school !== undefined || term !== undefined || targetedTeaching)) {
    const teachingTarget = targetedTeaching ? {space: objectId(space), subject: objectId(subject),
      teacher: teacher === undefined ? null : objectId(teacher)} : null;
    return {section, schoolId: id(school) ?? '', termId: id(term), teachingTarget};
  }
  if (section === 'accounts' && (school !== undefined || term !== undefined || account !== undefined)) {
    return {section, schoolId: typeof school === 'string' ? school : '', termId: null,
      accountId: account === undefined ? null : objectId(account)};
  }
  if (section === 'migration' && (school !== undefined || term !== undefined)) {
    // A term-only bookmark carries intent but does not identify a source school.
    return {section, schoolId: typeof school === 'string' ? school : '', termId: null};
  }
  if (['terms', 'npep-devices'].includes(section) && school === undefined && term !== undefined)
    return {section, schoolId: '', termId: typeof term === 'string' ? term : ''};
  if (!isScopedAdminSection(section) || school === undefined && term === undefined) return null;
  // An explicitly empty or repeated value is ambiguous and must not select another target.
  return {section, schoolId: id(school), termId: id(term)};
}

async function replacePageScope(school, term, accountId, teachingTarget, screenTarget) {
  const query = {...route.query, section: tab.value, school, term: term ?? undefined,
    ...(!props.legacyEnabled && {access: '1'}),
    account: accountId ?? undefined, screen: screenTarget?.binding ?? undefined, classId: screenTarget?.classId ?? undefined,
    space: teachingTarget?.space, subject: teachingTarget?.subject, teacher: teachingTarget?.teacher ?? undefined};
  await router.replace({query});
}

async function openAdminOAuth(provider) {
  try {
    sessionStorage.removeItem(adminScopeReturnKey);
    if (isScopedAdminSection(tab.value) && (!props.legacyEnabled || !isPlainEntry(route.query) || activeExplicitScope.value || returnedScope))
      sessionStorage.setItem(adminScopeReturnKey, JSON.stringify({
        section: tab.value, schoolId: activeExplicitScope.value ? activeExplicitScope.value.schoolId : requestedSchoolId || null,
        termId: activeExplicitScope.value?.termId ?? null, accountId: activeExplicitScope.value?.accountId ?? null,
        teachingTarget: activeExplicitScope.value?.teachingTarget ?? null,
        screenTarget: activeExplicitScope.value?.screenTarget ?? null,
        expiresAt: Date.now() + 15 * 60_000,
      }));
  } catch {
    // Keep the fixed OAuth return path even when local return context cannot be stored.
  }
  try {
    await startOAuthLogin(provider, "/classworks-admin");
  } catch (error) {
    try { sessionStorage.removeItem(adminScopeReturnKey); } catch { /* restricted session storage */ }
    errorMessage.value = describeApiError(error, "无法启动浏览器登录");
  }
}

function parseOrganization() {
  try {
    const organization = JSON.parse(organizationText.value);
    organization.school = organization.school || {};
    organization.school.teacherAuth = {
      mode: organizationAuthMode.value,
      allowOAuthFallback: organizationAllowOAuth.value,
      ...(organizationSharedPassword.value
        ? {sharedPassword: organizationSharedPassword.value}
        : {}),
    };
    return organization;
  } catch (error) {
    throw new Error(`JSON 格式错误：${error.message}`);
  }
}

let bootstrapVersion = 0;
async function bootstrap() {
  const version = ++bootstrapVersion;
  errorMessage.value = "";
  try {
    if (props.legacyEnabled || !signedIn.value) {
      const publicValues = await Promise.all([
        getOAuthProviders(),
        classworksV2Api.schools(),
        getLocalAuthStatus(),
      ]);
      if (version !== bootstrapVersion) return;
      [providers.value, publicSchools.value, localAuthStatus.value] = publicValues;
      if (!loginSchoolCode.value && publicSchools.value.length) {
        const pinned = activeExplicitScope.value;
        const school = publicSchools.value.find(school => school.id === (pinned ? pinned.schoolId : requestedSchoolId));
        loginSchoolCode.value = school?.code ?? (pinned ? '' : publicSchools.value[0].code);
      }
    }
    if (!signedIn.value) return;
    adminMembershipsStatus.value = "loading";
    const memberships = await Promise.all([
      classworksV2Api.profile(),
      classworksV2Api.mySchools(),
    ]);
    if (version !== bootstrapVersion) return;
    [profile.value, schoolMemberships.value] = memberships;
    adminMembershipsStatus.value = "loaded";
    const canManage = id => managerMemberships.value.some(({school}) => school.id === id);
    if (activeExplicitScope.value) {
      applyPageScope(activeExplicitScope.value);
      return;
    }
    const selectedSchoolLost = selectedSchoolId.value && !canManage(selectedSchoolId.value);
    if (selectedSchoolLost) selectedSchoolId.value = "";
    if (tab.value === "audit" && !selectedSchoolId.value &&
      (selectedSchoolLost || auditScopeUnavailable.value)) {
      auditScopeUnavailable.value = true;
      return;
    }
    if (!selectedSchoolId.value && managerMemberships.value.length) {
      selectedSchoolId.value = canManage(requestedSchoolId) ? requestedSchoolId : managerMemberships.value[0].school.id;
    }
  } catch (error) {
    if (version !== bootstrapVersion) return;
    if (signedIn.value) adminMembershipsStatus.value = "error";
    errorMessage.value = describeApiError(error, "加载学校管理信息失败");
  }
}

function applyPageScope(scope) {
  const school = managerMemberships.value.find(({school}) => school.id === scope.schoolId)?.school;
  selectedSchoolId.value = school?.id ?? '';
  const terms = school?.terms ?? [];
  selectedTermId.value = scope.termId === null
    ? terms.find(term => term.status === 'ACTIVE')?.id ??
      (scope.section === 'overview' || scope.section === adminEntrySection ? '' : terms[0]?.id ?? '')
    : terms.find(term => term.id === scope.termId)?.id ?? '';
  auditScopeUnavailable.value = scope.section === 'audit' && !school;
}

async function loginAdministrator() {
  loginBusy.value = true;
  errorMessage.value = "";
  try {
    await loginWithSchoolAccount({
      schoolCode: loginSchoolCode.value,
      username: loginUsername.value,
      password: loginPassword.value,
    });
    signedIn.value = true;
    loginPassword.value = "";
    await bootstrap();
  } catch (error) {
    errorMessage.value = describeApiError(error, "管理员登录失败");
  } finally {
    loginBusy.value = false;
  }
}

async function createFirstAdministrator() {
  loginBusy.value = true;
  errorMessage.value = "";
  try {
    await bootstrapSchoolAdministrator({
      setupKey: setupKey.value,
      schoolCode: setupSchoolCode.value,
      username: setupUsername.value,
      name: setupName.value,
      pin: setupPin.value,
    });
    signedIn.value = true;
    setupKey.value = "";
    setupPin.value = "";
    successMessage.value = "首位管理员已创建；现在请载入模板并使用相同学校代码导入学校。";
    await bootstrap();
  } catch (error) {
    errorMessage.value = describeApiError(error, "创建首位管理员失败");
  } finally {
    loginBusy.value = false;
  }
}

async function recoverOwnerPin() {
  loginBusy.value = true;
  errorMessage.value = "";
  try {
    await recoverSchoolOwner({
      setupKey: recoveryKey.value,
      schoolCode: loginSchoolCode.value,
      username: recoveryUsername.value,
      newPin: recoveryPin.value,
    });
    recoveryKey.value = "";
    recoveryPin.value = "";
    successMessage.value = "OWNER PIN 已恢复，请使用新 PIN 登录。";
  } catch (error) {
    errorMessage.value = describeApiError(error, "恢复 OWNER PIN 失败");
  } finally {
    loginBusy.value = false;
  }
}

async function loadTemplate() {
  try {
    const template = await classworksV2Api.organizationTemplate();
    syncOrganizationAuth(template);
    organizationText.value = JSON.stringify(template, null, 2);
    organizationReport.value = null;
  } catch (error) {
    errorMessage.value = describeApiError(error, "载入模板失败");
  }
}

async function loadOrganizationFile(value) {
  const file = Array.isArray(value) ? value[0] : value;
  if (!file) return;
  try {
    const organization = await readLegacyOrganizationFile(file);
    syncOrganizationAuth(organization);
    organizationText.value = JSON.stringify(organization, null, 2);
  } catch (error) {
    errorMessage.value = `${error.message} 原表已保留。`;
    return;
  }
  organizationReport.value = null;
}

function syncOrganizationAuth(organization) {
  organizationAuthMode.value = organization?.school?.teacherAuth?.mode ||
    organization?.school?.teacherAuthMode ||
    "LOCAL_PIN";
  organizationAllowOAuth.value = organization?.school?.teacherAuth?.allowOAuthFallback === true ||
    organization?.school?.allowOAuthTeacherLogin === true;
  organizationSharedPassword.value = "";
}

async function validateOrganization() {
  organizationBusy.value = true;
  errorMessage.value = "";
  try {
    organizationReport.value = await classworksV2Api.importOrganization(parseOrganization(), true);
  } catch (error) {
    organizationReport.value = validationFromError(error);
    if (!organizationReport.value) errorMessage.value = describeApiError(error, "组织配置预检失败");
  } finally {
    organizationBusy.value = false;
  }
}

async function commitOrganization() {
  if (!await confirmAction({
    title: "导入组织配置？",
    message: "正式导入会更新代码相同的学校、学期和班级配置。",
    details: ["建议先查看预检结果", "现有同代码项目会按导入内容更新"],
    confirmText: "确认导入",
    color: "warning",
  })) return;
  organizationBusy.value = true;
  try {
    organizationReport.value = await classworksV2Api.importOrganization(parseOrganization(), false);
    organizationTextSnapshot.value = organizationText.value;
    organizationAuthSnapshot = `${organizationAuthMode.value}:${organizationAllowOAuth.value}`;
    organizationSharedPassword.value = "";
    successMessage.value = "学校组织配置导入成功";
    await bootstrap();
  } catch (error) {
    organizationReport.value = validationFromError(error);
    errorMessage.value = describeApiError(error, "正式导入失败");
  } finally {
    organizationBusy.value = false;
  }
}

function assignmentPayload() {
  if (batchMode.value) {
    let parsed;
    try {
      parsed = JSON.parse(assignmentBatchText.value);
    } catch (error) {
      throw new Error(`教师分配 JSON 格式错误：${error.message}`);
    }
    return {
      schoolId: selectedSchoolId.value,
      termId: selectedTermId.value,
      assignments: Array.isArray(parsed) ? parsed : parsed.assignments,
    };
  }
  return {
    schoolId: selectedSchoolId.value,
    termId: selectedTermId.value,
    assignments: [{
      ...(selectedTeacherAuthMode.value === "OAUTH_EMAIL"
        ? {email: teacherEmail.value}
        : {
            username: teacherUsername.value,
            name: teacherName.value,
            ...(selectedTeacherAuthMode.value === "LOCAL_PIN" ? {pin: teacherPin.value} : {}),
          }),
      role: teacherRole.value,
      workspaceCodes: selectedWorkspaceCodes.value,
    }],
  };
}

function fillAssignmentExample() {
  const codes = workspaceOptions.value.slice(0, 2).map((item) => item.value);
  const assignments = selectedTeacherAuthMode.value === "OAUTH_EMAIL"
    ? [
        {email: "teacher1@example.com", role: "TEACHER", workspaceCodes: codes},
        {email: "teacher2@example.com", role: "TEACHER", workspaceCodes: codes.slice(0, 1)},
      ]
    : [
        {
          username: "wangls",
          name: "王老师",
          ...(selectedTeacherAuthMode.value === "LOCAL_PIN" ? {pin: "260101"} : {}),
          role: "TEACHER",
          workspaceCodes: codes,
        },
        {
          username: "lils",
          name: "李老师",
          ...(selectedTeacherAuthMode.value === "LOCAL_PIN" ? {pin: "260102"} : {}),
          role: "TEACHER",
          workspaceCodes: codes.slice(0, 1),
        },
      ];
  assignmentBatchText.value = JSON.stringify({
    assignments,
  }, null, 2);
}

function importTeacherAssignments(payload, dryRun) {
  if (selectedTerm.value?.status === "ARCHIVED")
    throw new Error("请在 NPEduConsole 的「学期管理 → 批量更正 → 核对本年级教师访问」确认历史直接访问。");
  return selectedTeacherAuthMode.value === "OAUTH_EMAIL"
    ? classworksV2Api.importWorkspaceMemberships(payload, dryRun)
    : classworksV2Api.importLocalTeachers(payload, dryRun);
}

function teacherDeliveryRows(payload, mode, schoolName) {
  if (mode === "OAUTH_EMAIL") return [];
  const people = new Map();
  for (const row of Array.isArray(payload.assignments) ? payload.assignments : []) {
    if (!row || typeof row !== "object") continue;
    const username = String(row.username ?? "").trim().toLowerCase();
    const name = String(row.name ?? "").trim();
    const pin = mode === "LOCAL_PIN" ? row.pin : "使用学校通用教师口令";
    const existing = people.get(username);
    if (existing && (existing.pin !== pin || existing.name !== name))
      throw new Error("同一教师短账号有不同姓名或 PIN，请先统一再提交。");
    const person = existing ?? {school: schoolName, username, name, pin, codes: new Set()};
    const spaces = row.workspaceCodes ?? row.workspaces;
    if (Array.isArray(spaces)) {
      for (const code of spaces) person.codes.add(String(code).trim().toUpperCase());
    }
    people.set(username, person);
  }
  return Array.from(people.values(), ({codes, ...row}) => ({...row, workspaces: [...codes].join("、")}));
}

function teacherValidationError(error) {
  const report = validationFromError(error);
  if (!report) return null;
  const {valid, errors, warnings, summary} = report;
  return {valid, errors, warnings, summary};
}

async function previewAssignment() {
  if (assignmentBusy.value || !selectedSchool.value || !selectedTermId.value) return;
  const scope = assignmentScope, edit = assignmentEdit;
  assignmentBusy.value = true;
  errorMessage.value = "";
  try {
    const payload = assignmentPayload();
    teacherDeliveryRows(payload, selectedTeacherAuthMode.value, selectedSchool.value.school.name);
    const report = await importTeacherAssignments(payload, true);
    if (scope === assignmentScope && edit === assignmentEdit) assignmentReport.value = report;
  } catch (error) {
    if (scope !== assignmentScope || edit !== assignmentEdit) return;
    assignmentReport.value = teacherValidationError(error);
    if ([401, 403].includes(error?.response?.status)) teacherCredentials.value = [];
    if (!assignmentReport.value) errorMessage.value = describeApiError(error, "教师分配预检失败");
  } finally {
    if (scope === assignmentScope) assignmentBusy.value = false;
  }
}

async function commitAssignment() {
  if (assignmentBusy.value || !assignmentReport.value?.valid || assignmentReport.value.imported || !selectedSchool.value || !selectedTermId.value) return;
  const scope = assignmentScope, edit = assignmentEdit;
  assignmentBusy.value = true;
  teacherCredentials.value = [];
  try {
    const payload = assignmentPayload();
    const rows = teacherDeliveryRows(payload, selectedTeacherAuthMode.value, selectedSchool.value.school.name);
    const report = await importTeacherAssignments(payload, false);
    if (scope !== assignmentScope) return;
    if (!report?.valid || report.imported !== true || report.dryRun !== false ||
        (report.term && report.term.id !== payload.termId))
      throw new Error("服务器未确认本次分配，请先核对教师名册。");
    teacherCredentials.value = rows;
    successMessage.value = "教师教学空间分配成功";
    if (edit === assignmentEdit) {
      selectedWorkspaceCodes.value = [];
      teacherPin.value = "";
      if (batchMode.value) assignmentBatchText.value = "";
      assignmentReport.value = report;
    }
    await loadRoster();
  } catch (error) {
    if (scope !== assignmentScope) return;
    if (edit === assignmentEdit) assignmentReport.value = teacherValidationError(error);
    errorMessage.value = describeApiError(error, "教师分配失败");
  } finally {
    if (scope === assignmentScope) assignmentBusy.value = false;
  }
}

function csvCell(value) {
  const text = String(value ?? "");
  const prefix = /^[\t\r\n]|^\s*[=+@-]/.test(text) ? "'" : "";
  return `"${prefix}${text.replaceAll('"', '""')}"`;
}

function downloadCsv(filename, headers, rows) {
  const csv = [headers, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
  const blob = new window.Blob(["\uFEFF", csv], {type: "text/csv;charset=utf-8"});
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function downloadRecentCredentials() {
  downloadCredentials("本次账号凭据.csv", recentCredentials.value);
}

function downloadTeacherCredentials() {
  if (teacherCredentials.value.length) downloadCredentials("教师初始凭据.csv", teacherCredentials.value);
}

function downloadCredentials(filename, credentials) {
  downloadCsv(filename,
    ["学校", "姓名", "短账号", "初始PIN/登录说明", "教学空间代码"],
    credentials.map((item) => [
      item.school,
      item.name,
      item.username,
      item.pin,
      item.workspaces,
    ]),
  );
}

async function loadRoster() {
  const read = ++rosterRead;
  const teacherScope = tab.value === "teachers" && legacySectionReady.value && !pageScopeIssue.value && !pageScope.value.teachingTarget;
  const termId = screenWorkspace.value ? selectedSchoolTerms.value.find(term => term.status === 'ACTIVE')?.id : selectedTermId.value;
  if (!signedIn.value || !selectedSchool.value || !termId || !(teacherScope || screenWorkspace.value)) {
    roster.value = null;
    return;
  }
  rosterBusy.value = true;
  try {
    const result = await classworksV2Api.workspaceMemberships(
      selectedSchoolId.value,
      termId,
    );
    if (read === rosterRead) roster.value = result;
  } catch (error) {
    if (read !== rosterRead) return;
    roster.value = null;
    if ([401, 403].includes(error?.response?.status)) {
      invalidateTeacherAssignment();
    }
    errorMessage.value = describeApiError(error, "加载教师名册失败");
  } finally {
    if (read === rosterRead) rosterBusy.value = false;
  }
}

async function removeMember(workspace, member) {
  if (!await confirmAction({
    title: "移除任课关系？",
    message: `将 ${teacherAccountLabel(member.account)} 从 ${workspace.name} 移除。`,
    confirmText: "确认移除",
    color: "warning",
  })) return;
  try {
    await classworksV2Api.removeWorkspaceMember(workspace.id, member.accountId);
    successMessage.value = "教师教学空间已移除";
    await loadRoster();
  } catch (error) {
    errorMessage.value = describeApiError(error, "移除教师失败");
  }
}

async function removeInvitation(workspace, invitation) {
  if (!await confirmAction({
    title: "取消待认领分配？",
    message: `${invitation.email} 将不再能认领 ${workspace.name}。`,
    confirmText: "确认取消",
    color: "warning",
  })) return;
  try {
    await classworksV2Api.removeWorkspaceInvitation(workspace.id, invitation.id);
    successMessage.value = "待认领分配已取消";
    await loadRoster();
  } catch (error) {
    errorMessage.value = describeApiError(error, "取消待认领分配失败");
  }
}

async function undoAdminOperation() {
  errorMessage.value = "";
  try {
    await executeUndo();
  } catch (error) {
    errorMessage.value = describeApiError(error, "撤销失败，数据可能已被其他管理员修改");
  }
}

function downloadAccountRoster() {
  downloadCsv(
    `${selectedSchool.value?.school.name || "学校"}-账号名册.csv`,
    ["姓名", "短账号", "学校角色", "状态", "最后登录", "当前教学空间"],
    localAccounts.value.map((account) => [
      account.name,
      account.username,
      account.schoolRole ? roleName(account.schoolRole) : "教师",
      account.disabled ? "停用" : "启用",
      account.lastLoginAt ? new Date(account.lastLoginAt).toLocaleString("zh-CN") : "从未登录",
      account.workspaces
        .filter((workspace) => workspace.term.status === "ACTIVE")
        .map((workspace) => workspace.name)
        .join("、"),
    ]),
  );
}

function termStatusName(status) {
  return {DRAFT: "草稿", ACTIVE: "启用", ARCHIVED: "已归档"}[status] || status;
}

function termStatusColor(status) {
  return {DRAFT: "warning", ACTIVE: "success", ARCHIVED: "grey"}[status] || "primary";
}

async function changeTermStatus(term, status) {
  if (termBusy.value || termOperation.value || !canUseWebTerms()) return;
  const school = selectedSchoolId.value;
  const scope = termStatusScope;
  const action = status === "ARCHIVED" ? "ARCHIVE" : "DRAFT";
  termBusy.value = true;
  try {
    const plan = await readWebTermPlan(school, term.id, action, false);
    if (!currentTermWorkspace(scope)) return;
    const details = plan ? [plan.nextActiveTerm ? `学生入口：${plan.nextActiveTerm.name}` : "学生暂无启用学期，整校迁出暂不可办。",
      ...plan.screens.map(webTermScreen)] : ["学生端只显示启用学期。离开启用状态会使原生旧配对失效。"];
    if (plan?.evidenceComplete === false) throw new Error("大屏归属或授权依据不足，请核对后重试。");
    if (!await confirmAction({
      title: `将学期设为${termStatusName(status)}？`,
      message: `将“${term.name}”设为${termStatusName(status)}。`,
      details,
      confirmText: `设为${termStatusName(status)}`,
      color: "warning",
    }) || !currentTermWorkspace(scope)) return;
    if (plan) await submitWebTermPlan(school, plan, false);
    else await writeLegacyTerm({kind: 'legacy', school, term: term.id, expectedStatus: status, label: `${term.name} · ${termStatusName(status)}`},
      () => classworksV2Api.setTermStatus(term.id, status));
    if (!currentTermWorkspace(scope)) return;
    successMessage.value = `学期已设为${termStatusName(status)}`;
    await bootstrap();
  } catch (error) {
    if (currentTermWorkspace(scope)) errorMessage.value = describeApiError(error, "更新学期状态失败");
  } finally {
    finishTermWork(scope);
  }
}

function termTransitionInput() {
  return {
    name: String(cloneTermName.value ?? '').trim(),
    academicYear: Number(cloneAcademicYear.value),
    semester: Number(cloneSemester.value),
    startsAt: cloneStartsAt.value || null,
    endsAt: cloneEndsAt.value || null,
    carryWorkspaceMembers: carryWorkspaceMembers.value,
    carryTeachingAssignments: carryTeachingAssignments.value,
    carryLeaderships: carryLeaderships.value,
    carryPendingInvitations: carryPendingInvitations.value,
  };
}

function termDraftSignature() {
  return JSON.stringify([cloneSourceTermId.value, termTransitionInput()]);
}

function setCloneSource(termId) {
  const source = selectedSchoolTerms.value.find(term => term.id === termId);
  cloneSourceTermId.value = source?.id ?? '';
  const year = source ? source.academicYear + (source.semester === 1 ? 0 : 1) : new Date().getFullYear();
  const semester = source?.semester === 1 ? 2 : 1;
  cloneAcademicYear.value = year;
  cloneSemester.value = semester;
  cloneTermName.value = source ? `${year}-${year + 1}学年第${semester === 1 ? '一' : '二'}学期` : '';
  termTransitionPreview.value = null;
}

function changeCloneSource(termId) {
  if (!termBusy.value && !termOperation.value && canUseWebTerms()) setCloneSource(termId);
}

function canUseWebTerms() {
  return tab.value === 'terms' && adminMembershipsStatus.value === 'loaded' && legacySectionReady.value && !pageScopeIssue.value;
}

function currentTermWorkspace(scope) {
  return scope === termStatusScope && canUseWebTerms();
}

function finishTermWork(scope) {
  if (scope !== termStatusScope) return;
  termBusy.value = termWriting.value = false;
}

async function previewTermTransition() {
  if (termBusy.value || termOperation.value || !canUseWebTerms() || !cloneSourceTermId.value) return;
  const scope = termStatusScope, signature = termDraftSignature();
  termBusy.value = true;
  errorMessage.value = "";
  try {
    const preview = await classworksV2Api.previewTermTransition(
      cloneSourceTermId.value,
      termTransitionInput(),
    );
    if (currentTermWorkspace(scope) && signature === termDraftSignature()) termTransitionPreview.value = preview;
  } catch (error) {
    if (!currentTermWorkspace(scope)) return;
    termTransitionPreview.value = null;
    errorMessage.value = describeApiError(error, "学期迁移预检失败");
  } finally {
    finishTermWork(scope);
  }
}

async function cloneTerm() {
  if (termBusy.value || termOperation.value || !canUseWebTerms() || !cloneSourceTermId.value) return;
  const scope = termStatusScope, school = selectedSchoolId.value;
  const source = cloneSourceTermId.value, input = termTransitionInput(), signature = termDraftSignature();
  if (!termTransitionPreview.value) {
    await previewTermTransition();
  }
  if (!currentTermWorkspace(scope) || !termTransitionPreview.value || signature !== termDraftSignature()) return;
  termBusy.value = true;
  try {
    if (!await confirmAction({
      title: '建立新学期草稿？',
      message: '将按照已核对的迁移选项创建新学期草稿，创建后仍可继续调整。',
      confirmText: '创建草稿',
    }) || !currentTermWorkspace(scope) || signature !== termDraftSignature()) return;
    const result = await writeLegacyTerm({kind: 'legacy', school, term: source, label: `复制草稿「${input.name}」`, name: input.name,
      target: {academicYear: input.academicYear, semester: input.semester}},
    () => classworksV2Api.createTermTransition(source, input));
    if (!currentTermWorkspace(scope)) return;
    const summary = Number.isInteger(result.workspaces) && Number.isInteger(result.teachingAssignments)
      ? `复制 ${result.workspaces} 个教学空间、${result.teachingAssignments} 条任课关系。` : '';
    successMessage.value = `已创建草稿学期「${result.name}」。${summary}`;
    termTransitionPreview.value = null;
    if (signature === termDraftSignature()) termDraftBaseline.value = signature;
    await bootstrap();
  } catch (error) {
    if (currentTermWorkspace(scope)) errorMessage.value = describeApiError(error, "建立新学期失败");
  } finally {
    finishTermWork(scope);
  }
}

async function prepareTermActivation(term) {
  if (termBusy.value || termOperation.value || !canUseWebTerms()) return;
  const school = selectedSchoolId.value;
  const scope = termStatusScope;
  termBusy.value = true;
  errorMessage.value = "";
  activationReadiness.value = null;
  activationForce.value = false;
  activationRebindScreens.value = true;
  try {
    const readiness = await webActivationReview(school, term.id, true);
    if (!currentTermWorkspace(scope)) return;
    activationReadiness.value = readiness;
    termActivationDialog.value = true;
  } catch (error) {
    if (currentTermWorkspace(scope)) errorMessage.value = describeApiError(error, "学期启用检查失败");
  } finally {
    finishTermWork(scope);
  }
}

async function activateTerm() {
  const readiness = activationReadiness.value;
  const school = selectedSchoolId.value;
  const scope = termStatusScope;
  if (termBusy.value || termOperation.value || !canUseWebTerms() || !readiness?.term?.id || readiness.schoolId !== school) return;
  termBusy.value = true;
  errorMessage.value = "";
  try {
    const result = readiness.proof ? await submitWebTermPlan(school, readiness, activationForce.value) :
      await writeLegacyTerm({kind: 'legacy', school, term: readiness.term.id, expectedStatus: 'ACTIVE', label: `启用「${readiness.term.name}」`}, () =>
        classworksV2Api.activateTermTransition(readiness.term.id, {
      force: activationForce.value,
      rebindScreens: activationRebindScreens.value,
      expectedVersion: readiness.activationVersion,
      expectedProof: readiness.activationProof,
    }));
    if (!currentTermWorkspace(scope)) return;
    successMessage.value = `已切换到${result.term.name}，迁移 ${result.reboundScreens} 台大屏。`;
    termActivationDialog.value = false;
    await bootstrap();
  } catch (error) {
    if (!currentTermWorkspace(scope)) return;
    if (termOperation.value) termActivationDialog.value = false;
    errorMessage.value = describeApiError(error, "启用学期失败");
    if (error.response?.data?.code === "TERM_ACTIVATION_CHANGED") {
      const changes = error.response.data.details?.changes;
      if (changes?.length) errorMessage.value += "。" + changes.join(" ");
      termActivationDialog.value = false;
      activationReadiness.value = null;
    }
  } finally {
    finishTermWork(scope);
  }
}

async function readWebTermPlan(school, termId, action, rebindScreens) {
  try {
    const plan = await classworksV2Api.previewTermStatus(school, termId, {action, rebindScreens});
    if (plan?.schoolId !== school || plan.term?.id !== termId || plan.action !== action || plan.rebindScreens !== rebindScreens)
      throw new Error('服务器返回的学期或迁屏选项与原操作不符。');
    return plan;
  } catch (error) {
    if (error.response?.status !== 404 || error.response?.data?.code === "TERM_NOT_FOUND") throw error;
    return null;
  }
}

function webTermScreen(row) {
  const oldRoom = row.fromClass ? `${row.fromClass.termName} · ${row.fromClass.name}` : "原班待核对";
  const newRoom = row.rebound && row.targetClass ? `迁入${row.targetClass.name}` : "保留原班";
  const impact = row.nativeImpact === "VERIFY" ? "授权待核对" :
    (row.archiveInvalidatesNative || row.nativeImpact === "REPAIR_REQUIRED") ? "旧原生配对失效，需现场重新配对" :
      row.placementNeeded ? "无匹配班，待安排" : "";
  return `${row.name}（${row.bindingId}） · ${oldRoom} · ${newRoom}${impact ? ` · ${impact}` : ""}`;
}

async function webActivationReview(school, termId, rebindScreens) {
  const plan = await readWebTermPlan(school, termId, "ACTIVATE", rebindScreens);
  if (plan) return {...plan, ready: plan.canApply && !plan.blockingDiagnostics.length,
    mappedScreens: plan.screens.filter(row => row.rebound).length,
    unmappedScreens: plan.screens.filter(row => row.placementNeeded)};
  const legacy = await classworksV2Api.termTransitionReadiness(termId);
  if (legacy?.term?.id !== termId || (legacy.schoolId && legacy.schoolId !== school))
    throw new Error('服务器返回的启用检查与原学期不符。');
  return {...legacy, schoolId: school};
}

async function refreshTermActivation() {
  const prior = activationReadiness.value;
  if (!prior || !termActivationDialog.value || termBusy.value || termOperation.value || !canUseWebTerms()) return;
  activationForce.value = false;
  if (!prior.proof) return;
  const school = selectedSchoolId.value;
  const scope = termStatusScope;
  termBusy.value = true;
  try {
    const value = await webActivationReview(school, prior.term.id, activationRebindScreens.value);
    if (currentTermWorkspace(scope) && termActivationDialog.value) activationReadiness.value = value;
  } catch (error) {
    if (currentTermWorkspace(scope)) {
      activationReadiness.value = null;
      termActivationDialog.value = false;
      errorMessage.value = describeApiError(error, "大屏选项未能重新核对");
    }
  } finally {
    finishTermWork(scope);
  }
}

const termOperationKey = computed(() => {
  const school = pageScopeSchool.value?.id, actor = profile.value?.id;
  if (!signedIn.value || tab.value !== 'terms' || !school || !actor || selectedSchoolId.value !== school) return '';
  if (!props.legacyEnabled && (!activeExplicitScope.value?.termId || activeExplicitScope.value.section !== 'terms')) return '';
  return termOperationStorageKey(getServerUrl(), actor, school);
});
const landingTermOperation = computed(() => tab.value === adminEntrySection && signedIn.value &&
  adminMembershipsStatus.value === 'loaded' && pageScopeSchool.value?.id === selectedSchoolId.value
  ? readWebTermOperation(termOperationStorageKey(getServerUrl(), profile.value?.id, selectedSchoolId.value), selectedSchoolId.value)
  : null);

function restoreTermOperation(key) {
  const operation = readWebTermOperation(key, selectedSchoolId.value);
  return props.legacyEnabled || operation?.term === activeExplicitScope.value?.termId ? operation : null;
}

function rememberTermOperation(key, operation) {
  if (key) try {
    if (operation) sessionStorage.setItem(key, JSON.stringify(operation));
    else sessionStorage.removeItem(key);
  } catch { /* Keep the operation available in this page if storage is unavailable. */ }
  if (key === termOperationKey.value) {
    termOperation.value = operation;
    termCanRetry.value = termObservedLegacy.value = false;
  }
}

function uncertainTermWrite(error) {
  const status = error.response?.status;
  return !status || status === 408 || status >= 500;
}

async function writeLegacyTerm(operation, write) {
  const key = termOperationKey.value;
  termWriting.value = true;
  rememberTermOperation(key, operation);
  try {
    const result = await write();
    const affected = result?.term ?? result;
    const matches = operation.target
      ? typeof affected?.id === 'string' && affected.id.length > 0 && affected.id !== operation.term &&
        affected.status === 'DRAFT' && affected.name === operation.name
      : affected?.id === operation.term && affected.status === operation.expectedStatus;
    if (!matches) throw new Error('旧接口未返回可确认的学期结果。');
    rememberTermOperation(key, null);
    return result;
  } catch (error) {
    if (!uncertainTermWrite(error)) {
      rememberTermOperation(key, null);
      throw error;
    }
    throw new Error('旧接口没有本人回执。请先只读核对服务器现状，勿重复提交。');
  }
}

function verifiedWebTermReceipt(operation, receipt) {
  const expectedStatus = {ACTIVATE: 'ACTIVE', ARCHIVE: 'ARCHIVED', DRAFT: 'DRAFT'}[operation.body.action];
  if (receipt?.requestId !== operation.body.requestId || receipt.term?.id !== operation.term ||
      receipt.term.status !== expectedStatus || receipt.operation !== operation.body.action || receipt.rebindScreens !== operation.body.rebindScreens)
    throw new Error('服务器返回的学期回执与本次操作不相符。');
  return receipt;
}

async function findWebTermReceipt(operation) {
  try {
    const result = await classworksV2Api.termStatusReceipt(operation.school, operation.body.requestId);
    return verifiedWebTermReceipt(operation, result?.receipt);
  } catch (error) {
    if (error.response?.data?.code !== "TERM_STATUS_RECEIPT_NOT_FOUND") throw error;
    return null;
  }
}

async function submitWebTermPlan(school, plan, force) {
  const operation = {kind: 'status', school, term: plan.term.id, label: `${plan.term.name} · 学期状态`, body: {
    requestId: globalThis.crypto.randomUUID(), proof: plan.proof, action: plan.action, rebindScreens: plan.rebindScreens, force}};
  return sendWebTermStatus(operation, termOperationKey.value);
}

async function sendWebTermStatus(operation, key) {
  const scope = termStatusScope;
  termWriting.value = true;
  rememberTermOperation(key, operation);
  let result;
  try {
    result = await classworksV2Api.commitTermStatus(operation.school, operation.term, operation.body);
  } catch (error) {
    if (scope === termStatusScope) termWriting.value = false;
    const code = error.response?.data?.code;
    const definitelyRejected = !uncertainTermWrite(error) && ['TERM_STATUS_REQUEST_INVALID', 'TERM_STATUS_UNCHANGED',
      'TERM_SCREEN_EVIDENCE_UNAVAILABLE', 'TERM_NOT_FOUND'].includes(code);
    if (definitelyRejected) {
      rememberTermOperation(key, null);
      throw error;
    }
    if (currentTermWorkspace(scope)) {
      const confirmed = await findWebTermReceipt(operation);
      if (confirmed) {
        rememberTermOperation(key, null);
        return confirmed;
      }
      throw new Error('暂未查到原编号回执。请先只读核对原操作。');
    }
    throw error;
  }
  if (result?.state === 'APPLIED') {
    try {
      const receipt = verifiedWebTermReceipt(operation, result.receipt);
      rememberTermOperation(key, null);
      return receipt;
    } catch { /* An inconsistent response does not prove whether the original write committed. */ }
  }
  if (result?.state === 'STALE' && Array.isArray(result.changes) && result.preview?.schoolId === operation.school &&
    result.preview.term?.id === operation.term && result.preview.action === operation.body.action &&
    result.preview.rebindScreens === operation.body.rebindScreens) {
    rememberTermOperation(key, null);
    throw new Error(`本次零写入。${result.changes.join(' ') || '请重新预览。'}`);
  }
  if (!currentTermWorkspace(scope)) throw new Error('原操作结果待核对。');
  termWriting.value = false;
  const confirmed = await findWebTermReceipt(operation);
  if (confirmed) {
    rememberTermOperation(key, null);
    return confirmed;
  }
  throw new Error('提交结果无法核实。已保留原编号，请先只读核对原操作。');
}

async function checkOriginalTermOperation() {
  const operation = termOperation.value, key = termOperationKey.value, scope = termStatusScope;
  if (!key || !operation || termBusy.value || !sectionPolicy.value || sectionPolicyError.value || pageScopeIssue.value) return;
  termBusy.value = true;
  errorMessage.value = successMessage.value = '';
  try {
    if (operation.kind === 'status') {
      const receipt = await findWebTermReceipt(operation);
      if (scope !== termStatusScope) return;
      if (receipt) {
        rememberTermOperation(key, null);
        successMessage.value = `已查到本人的原编号回执。${receipt.term.name}当时为${termStatusName(receipt.term.status)}。`;
        await bootstrap();
      } else {
        termCanRetry.value = true;
        successMessage.value = interceptSection.value
          ? '暂未查到原编号回执。本站学期运维只可在网页核对。请在 Console 查看原学期，或联系站点管理员恢复该栏目后再办理。'
          : '暂未查到原编号回执。网页兼容入口可明确选择按原编号重试。';
      }
      return;
    }
    const memberships = await classworksV2Api.mySchools();
    if (scope !== termStatusScope) return;
    const membership = memberships.find(row => row.school.id === operation.school && ['OWNER', 'ADMIN'].includes(row.role));
    if (!membership) { await bootstrap(); return; }
    const current = membership.school.terms?.find(term => operation.target
      ? term.academicYear === operation.target.academicYear && term.semester === operation.target.semester
      : term.id === operation.term);
    termObservedLegacy.value = true;
    successMessage.value = current ? `服务器现有学期「${current.name}」（${termStatusName(current.status)}，编号 ${current.id}）。旧接口未提供本人回执。`
      : '服务器目前未列出对应学期。旧接口未提供本人回执。';
  } catch (error) {
    if (scope === termStatusScope) errorMessage.value = describeApiError(error, '未能查回原学期操作');
  } finally { finishTermWork(scope); }
}

function finishLegacyTermCheck() {
  if (termObservedLegacy.value && !termBusy.value) rememberTermOperation(termOperationKey.value, null);
}

async function retryOriginalTermStatus() {
  const operation = pendingTermStatus.value, key = termOperationKey.value, scope = termStatusScope;
  if (!operation || !key || !termCanRetry.value || pageScope.value.termId !== operation.term || !canUseWebTerms() || termBusy.value) return;
  termBusy.value = true;
  try {
    const receipt = await sendWebTermStatus(operation, key);
    if (!currentTermWorkspace(scope)) return;
    successMessage.value = `已核对原编号。${receipt.term.name}已${termStatusName(receipt.term.status)}。`;
    await bootstrap();
  } catch (error) {
    if (currentTermWorkspace(scope)) errorMessage.value = describeApiError(error, '未能核对原学期操作');
  } finally { finishTermWork(scope); }
}

function invalidateTeacherAssignment() {
  assignmentScope++;
  assignmentBusy.value = false;
  assignmentReport.value = null;
  teacherCredentials.value = [];
  teacherPin.value = "";
  teacherName.value = "";
  teacherUsername.value = "";
  teacherEmail.value = "";
  assignmentBatchText.value = "";
  selectedWorkspaceCodes.value = [];
}
watch([selectedSchoolId, selectedTermId, signedIn, () => profile.value?.id, () => selectedSchool.value?.role,
  selectedTeacherAuthMode], () => {
  rosterRead++;
  rosterBusy.value = false;
  roster.value = null;
  invalidateTeacherAssignment();
}, {flush: "sync"});
watch(tab, (_, previous) => {
  if (previous === "teachers") invalidateTeacherAssignment();
}, {flush: "sync"});
function loadAdminSummaries() {
  if (interceptSection.value) return;
  if (screenWorkspace.value) loadScreenAccounts();
  if (screenWorkspace.value || tab.value === "teachers" && legacySectionReady.value && !pageScopeIssue.value && !pageScope.value.teachingTarget)
    loadSchoolHomeworkSettings();
}
watch(selectedSchoolId, () => {
  if (selectedSchoolId.value) auditScopeUnavailable.value = false;
  const activeTerm = selectedSchoolTerms.value.find((term) => term.status === "ACTIVE");
  const explicitTerm = activeExplicitScope.value?.termId;
  const preferredTerm = selectedSchoolTerms.value.find((term) => term.id === (explicitTerm ?? requestedTermId));
  if (tab.value === adminEntrySection) {
    selectedTermId.value = activeTerm?.id ?? '';
  } else if (tab.value === 'overview') {
    const savedTerm = !activeExplicitScope.value && selectedSchoolId.value === requestedSchoolId ? preferredTerm : null;
    selectedTermId.value = explicitTerm != null ? preferredTerm?.id ?? '' : savedTerm?.id ?? activeTerm?.id ?? '';
  } else {
    selectedTermId.value = explicitTerm != null ? preferredTerm?.id ?? '' : preferredTerm?.id || activeTerm?.id || termOptions.value[0]?.value || '';
  }
  requestedTermId = "";
  recentCredentials.value = [];
  if (!interceptSection.value) loadAdminSummaries();
});
watch(interceptSection, (blocked) => {
  if (!blocked && selectedSchoolId.value) {
    loadAdminSummaries();
    loadRoster();
  }
});
watch(organizationText, () => {
  organizationReport.value = null;
});
watch([organizationAuthMode, organizationAllowOAuth, organizationSharedPassword], () => {
  organizationReport.value = null;
});
watch([
  teacherEmail,
  teacherUsername,
  teacherName,
  teacherPin,
  teacherRole,
  selectedWorkspaceCodes,
  batchMode,
  assignmentBatchText,
], () => {
  assignmentEdit++;
  assignmentReport.value = null;
}, {deep: true, flush: "sync"});
watch(selectedTermId, () => {
  selectedWorkspaceCodes.value = [];
  assignmentReport.value = null;
});
watch([selectedTermId, selectedSchoolId, () => selectedSchool.value?.role, selectedTeacherAuthMode], loadRoster);
watch([tab, legacySectionReady, pageScopeIssue, () => pageScope.value.teachingTarget], ([value]) => {
  if (value === "teachers") {
    loadRoster();
    loadAdminSummaries();
  }
});
watch(screenWorkspace, ready => {
  if (ready) {
    loadRoster();
    loadAdminSummaries();
    startDutyPolling();
  } else leaveScreenScope();
});
watch([tab, selectedSchoolId, selectedTermId, sectionPolicy], ([section, schoolId, termId]) => {
  if (!props.legacyEnabled || !signedIn.value || !schoolId || !sectionPolicy.value || section === adminEntrySection) return;
  try {
    localStorage.setItem(ADMIN_CONTEXT_KEY, JSON.stringify({tab: section, schoolId, termId}));
  } catch {
    // URL state remains available when local storage is restricted.
  }
  if (activeExplicitScope.value) return;
  const nextQuery = {...route.query, section, school: schoolId};
  const urlTermId = section === 'migration' || section === 'accounts' ? '' : termId;
  if (urlTermId) nextQuery.term = urlTermId;
  else delete nextQuery.term;
  if (section !== 'accounts') delete nextQuery.account;
  if (!['structure', 'teachers'].includes(section)) {
    delete nextQuery.space;
    delete nextQuery.subject;
    delete nextQuery.teacher;
  }
  if (section !== "screens" || route.query.school !== schoolId || route.query.term !== termId) {
    delete nextQuery.screen;
    delete nextQuery.classId;
  }
  const unchanged = String(route.query.section || "") === section &&
    String(route.query.school || "") === schoolId &&
    String(route.query.term || "") === urlTermId;
  if (!unchanged) void router.replace({query: nextQuery});
});
function scopeMatchesSelection(scope) {
  return scope.schoolId === selectedSchoolId.value &&
    (scope.section !== 'accounts' || scope.accountId === (activeExplicitScope.value?.accountId ?? null)) &&
    (!['structure', 'teachers'].includes(scope.section) || JSON.stringify(scope.teachingTarget) === JSON.stringify(activeExplicitScope.value?.teachingTarget ?? null)) &&
    (scope.section !== 'screens' || JSON.stringify(scope.screenTarget) === JSON.stringify(activeExplicitScope.value?.screenTarget ?? null)) &&
    (scope.termId === null ? activeExplicitScope.value?.termId == null : scope.termId === selectedTermId.value);
}
let confirmedDiscardRoute = '';
const sectionForRoute = query => isPlainEntry(query) && sectionPolicy.value?.overviewRelease
  ? adminEntrySection : normalizeAdminSection(query.section);
onBeforeRouteUpdate(async to => {
  confirmedDiscardRoute = '';
  const target = readPageScope(to.query);
  const destination = sectionForRoute(to.query);
  if (!target && (destination === adminEntrySection || ['terms', 'structure', 'teachers', 'screens'].includes(tab.value)) &&
      currentSectionHasUnsavedChanges.value &&
      ADMIN_TABS.has(destination) && destination !== tab.value) {
    const approved = await confirmDiscardCurrentSection();
    if (approved) confirmedDiscardRoute = to.fullPath;
    return approved;
  }
  if (!target || !currentSectionHasUnsavedChanges.value) return;
  if (scopeMatchesSelection(target) && (target.section === tab.value || sharesNpepManager(target.section))) return;
  return confirmDiscardCurrentSection();
});
watch(() => route.query, query => {
  const target = readPageScope(query);
  if (target) {
    const previous = explicitPageScope.value;
    if (previous?.section === target.section && previous.schoolId === target.schoolId && previous.termId === target.termId &&
      previous.accountId === target.accountId && JSON.stringify(previous.teachingTarget) === JSON.stringify(target.teachingTarget) &&
      JSON.stringify(previous.screenTarget) === JSON.stringify(target.screenTarget)) return;
    const alreadySelected = scopeMatchesSelection(target) && (target.section === tab.value || sharesNpepManager(target.section));
    explicitPageScope.value = target;
    if (alreadySelected) {
      tab.value = target.section;
      return;
    }
    // Drop the old business scope before resolving browser history, including same-school term changes.
    if (!signedIn.value && target.schoolId !== previous?.schoolId) loginSchoolCode.value = loginPassword.value = '';
    adminMembershipsStatus.value = 'loading';
    selectedSchoolId.value = selectedTermId.value = '';
    auditScopeUnavailable.value = continueWebAudit.value = false;
    tab.value = target.section;
    void bootstrap();
    return;
  }
  const value = sectionForRoute(query);
  const preconfirmed = confirmedDiscardRoute === route.fullPath;
  confirmedDiscardRoute = '';
  if (isScopedAdminSection(value)) explicitPageScope.value = null;
  if (value === adminEntrySection && isPlainEntry(query)) {
    void navigateAdminTab(value, preconfirmed).then(changed => {
      if (!changed) return;
      selectedTermId.value = selectedSchoolTerms.value.find(term => term.status === 'ACTIVE')?.id ?? '';
      if (!selectedSchoolId.value) void bootstrap();
    });
    return;
  }
  if (!ADMIN_TABS.has(value) || value === tab.value) return;
  void navigateAdminTab(value, preconfirmed).then((changed) => {
    if (!changed) void router.replace({query: {...route.query, section: tab.value}});
  });
});
watch([termOperationKey, () => tab.value === 'terms' ? selectedTermId.value : '',
  () => tab.value === 'terms' ? selectedSchool.value?.role : null, interceptSection], ([key, term]) => {
  termStatusScope++;
  termBusy.value = termWriting.value = false;
  termCanRetry.value = termObservedLegacy.value = false;
  termOperation.value = restoreTermOperation(key);
  activationReadiness.value = null;
  termActivationDialog.value = activationForce.value = false;
  activationRebindScreens.value = true;
  cloneStartsAt.value = cloneEndsAt.value = '';
  carryWorkspaceMembers.value = carryTeachingAssignments.value = carryLeaderships.value = true;
  carryPendingInvitations.value = false;
  // Selected term has already been checked against the explicitly requested school and term.
  setCloneSource(term);
  termDraftBaseline.value = termDraftSignature();
}, {flush: 'pre'});
watch([
  cloneTermName,
  cloneAcademicYear,
  cloneSemester,
  cloneStartsAt,
  cloneEndsAt,
  carryWorkspaceMembers,
  carryTeachingAssignments,
  carryLeaderships,
  carryPendingInvitations,
], () => {
  termTransitionPreview.value = null;
});
function warnBeforeUnload(event) {
  if (!currentSectionHasUnsavedChanges.value) return;
  event.preventDefault();
  event.returnValue = "";
}

onBeforeRouteLeave(() => !screenAccountAccessAllowed() || confirmDiscardCurrentSection());
onMounted(() => {
  window.addEventListener("beforeunload", warnBeforeUnload);
  void loadSectionPolicy();
  if (returnedScope?.scope && !route.query.section) {
    void replacePageScope(returnedScope.scope.schoolId ?? undefined, returnedScope.scope.termId, returnedScope.scope.accountId,
      returnedScope.scope.teachingTarget, returnedScope.scope.screenTarget);
  }
  bootstrap();
});
onUnmounted(() => {
  sectionPolicyLifetime.abort();
  assignmentScope++;
  rosterRead++;
  bootstrapVersion++;
  window.removeEventListener("beforeunload", warnBeforeUnload);
});
</script>

<style scoped>
.admin-page {
  max-width: 1500px;
}
.admin-navigation-panel {
  float: left;
  width: 260px;
}
.admin-mobile-page-switcher { display: none; }
.admin-content-with-navigation {
  margin-left: 280px;
  min-width: 0;
}

@media (max-width: 959px) {
  .admin-screen-scope { display: none; }
  .admin-navigation-panel {
    float: none;
    margin-bottom: 20px;
    width: 100%;
  }
  .admin-mobile-page-switcher {
    background: rgba(var(--v-theme-surface), 0.96);
    display: block;
    padding: 8px;
    position: sticky;
    top: 72px;
    z-index: 5;
  }
  .admin-content-with-navigation { margin-left: 0; }
}

</style>
