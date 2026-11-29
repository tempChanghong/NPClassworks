# NPClassworks 前后端通用部署指南

> 适用版本：前端 NPClassworks `v1.0.0 Nijika`、后端 NPClassworksKV `v1.0.0 Nijika` 及后续兼容版本  
> 推荐系统：Ubuntu Server 24.04 LTS  
> 默认示例域名：`cs.example.com`，部署时请替换为实际域名

本文覆盖三种生产部署方式：

- **单服务器部署**：Caddy、前端、后端和 PostgreSQL 均在同一台服务器上。适合单校部署和初期使用，也是当前仓库自动化脚本完整支持的方式。
- **共享服务器部署**：服务器已有统一 Caddy/Nginx 和其他站点；NPClassworks 不占用 80/443，只向本机回环地址提供两个高位端口。
- **多服务器部署**：公网网关/前端、后端、PostgreSQL 分离。适合已有基础设施、需要隔离数据库或后续扩容的环境。

无论采用哪种方式，都建议浏览器只访问一个 HTTPS 域名。网关按路径把 API 和 Socket.IO 请求转给后端，其余请求交给前端。这样可以避免跨域、Cookie、PWA 和通知权限方面的额外问题。

公开站 `newfires.top` 使用独立的静态发布流程，浏览器连接 `api.newfires.top`。维护公开站时按[公开站静态发布验收](public-static-release.md)操作。

## 1. 部署结构选择

| 项目 | 独占单服务器 | 共享服务器 | 多服务器 |
| --- | --- | --- | --- |
| 部署难度 | 低 | 低至中 | 中高 |
| 公网入口 | 项目内置 Caddy | 服务器现有网关 | 独立网关 |
| 80/443 | 由本项目占用 | 不占用 | 由网关占用 |
| 网络要求 | Docker 内部网络 | 本机回环网络 | 服务器间需可靠私网 |
| 当前脚本支持 | 完整 | 完整 | 需按本文拆分执行 |
| 推荐场景 | 独占主机 | 已托管其他网站 | 已有分布式基础设施 |

小规模单校可从 2 核 CPU、4 GB 内存起步；磁盘应根据备份保留期和附件增长预留空间。正式上线前应进行实际并发测试，不能仅按人数估算。

## 2. 公共准备工作

### 2.1 软件与目录

服务器需要：

- Git
- Docker Engine 和 Docker Compose 插件
- Node.js 22+
- pnpm 10+

建议让两个仓库保持同级：

```text
/opt/npclassworks/
├── NPClassworks/       # 前端
└── NPClassworksKV/     # 后端及联合 Compose
```

示例：

```bash
sudo mkdir -p /opt/npclassworks
sudo chown "$USER":"$USER" /opt/npclassworks
cd /opt/npclassworks
git clone https://github.com/tempChanghong/NPClassworks.git
git clone https://github.com/tempChanghong/NPClassworksKV.git
corepack enable
```

确认环境：

```bash
docker version
docker compose version
node --version
pnpm --version
```

### 2.2 域名与端口

为站点域名添加指向公网网关的 A 记录；仅当服务器确实配置了 IPv6 时才添加 AAAA 记录。

公网通常只需开放：

- SSH 管理端口，且应限制来源或使用密钥登录；
- TCP 80，用于 HTTP 跳转和证书签发；
- TCP 443，用于 HTTPS；
- UDP 443，可选，用于 HTTP/3。

不要把后端 `3000` 或 PostgreSQL `5432` 直接暴露到公网。

### 2.3 生产密钥

以下值必须彼此不同，并使用至少 32 字符的强随机值：

- `POSTGRES_PASSWORD`
- `JWT_SECRET`
- `REFRESH_TOKEN_SECRET`
- `METRICS_TOKEN`
- `BOOTSTRAP_SETUP_KEY`

`BOOTSTRAP_SETUP_KEY` 是首次初始化和 OWNER 恢复密钥，不是管理员或教师的日常登录密码。应由部署负责人离线保存，不得提交到 Git、聊天记录或公开工单。

OAuth 是可选的备用登录方式。使用教师短账号与 PIN 时，无需配置 OAuth Client ID 和 Client Secret。

## 3. 单服务器部署（推荐起步方案）

### 3.1 结构

```text
浏览器
  │ HTTPS
  ▼
Caddy :80/:443
  ├── 静态页面 ──> frontend (Nginx)
  └── API/Socket.IO ──> backend (Node.js)
                              │
                              └──> postgres
```

仓库根目录的 `NPClassworksKV/docker-compose.yml` 已包含四个服务：

- `caddy`：唯一对公网开放的入口，自动申请和续期 TLS 证书；
- `frontend`：构建并托管 PWA 静态文件；
- `backend`：API、认证和 Socket.IO；
- `postgres`：PostgreSQL 数据库，仅在 Compose 内部网络可见。

### 3.2 初始化配置

```bash
cd /opt/npclassworks/NPClassworksKV
pnpm install --frozen-lockfile
pnpm run deploy:init
```

编辑 `deploy/.env.production`，至少确认：

```dotenv
CLASSWORKS_DOMAIN=cs.example.com
POSTGRES_USER=classworks
POSTGRES_DB=classworks
POSTGRES_PASSWORD=<随机强密码>
JWT_SECRET=<随机强密钥>
REFRESH_TOKEN_SECRET=<另一随机强密钥>
METRICS_TOKEN=<随机强密钥>
BOOTSTRAP_SETUP_KEY=<一次性初始化密钥>
BACKUP_RETENTION_DAYS=14
ALLOW_OAUTH_BOOTSTRAP=false
```

检查配置：

```bash
pnpm run deploy:check
```

不要修改或提交 `deploy/.env.production.example` 来保存真实密码。

### 3.3 启动

确保 DNS 已经指向本机，并且 80/443 未被其他 Web 服务占用：

```bash
pnpm run deploy:up
docker compose --env-file deploy/.env.production ps
```

后端容器启动时会先执行 `prisma migrate deploy`。如果数据库迁移失败，后端不会绕过迁移继续运行。

查看启动日志：

```bash
docker compose --env-file deploy/.env.production logs --tail=200 backend frontend caddy postgres
```

### 3.4 首次初始化 OOBE

服务就绪后打开：

```text
https://cs.example.com/setup
```

管理员的 Windows x64 电脑可以从该页获取 NPEduConsole。部署人员把发行包的 ZIP 与同批 `console-release.json` 放在**前端**静态目录 `/downloads/npeduconsole/`。例如使用 Compose 时，将准备好的目录只读挂载到前端容器 `/usr/share/nginx/html/downloads/npeduconsole`。升级先放新 ZIP，再替换清单。两个文件须允许同站匿名 GET，ZIP 同时支持 HEAD，清单以 `application/json` 提供，ZIP 以 `application/zip` 或 `application/octet-stream` 提供。部署目录只放可公开分发的发行件。撤下清单后，下次打开页面直接使用网页向导。

支持桌面开通的 KV 在未完成初始化时会提供两种入口。选择「获取 Windows 管理端」后，网页核对文件大小和 SHA-256，管理员解压并打开 `NPEduConsole.App.exe`，选择「首次配置学校服务器」。同源部署复制一次学校网页地址；分离部署还需勾选「使用独立 KV 地址」，复制含实际端口的 KV 服务地址。部署密钥在选定的向导内输入。桌面创建或恢复学校后，首位所有者真实登录即可进入「开学配置」。

已有学校可用同一地址续办未完成的初始化。缺少 Windows 发行包或手头只有浏览器时，仍可在 `/setup` 完成初始化和迁入。已经开通的实例从「查看管理入口」进入学校管理指引。

选择「继续使用网页版」时，使用 `BOOTSTRAP_SETUP_KEY` 进入原向导，依次完成：

1. 创建首位 OWNER 管理员；
2. 创建学校和启用学期；
3. 选择教师登录方式；
4. 导入或手动配置行政班、走班、教师和任课关系；
5. 创建并绑定班级大屏账号。

组织导入、教师分配和大屏创建可在 OOBE 中跳过，之后在学校管理后台补充。初始化密钥仍应保留在部署侧，用于必要的 OWNER 恢复。

#### 管理总览与浏览器故障诊断

网页「管理总览」默认开放，也可按站点独立试停。分享指定学期的总览，请使用带有 `section=overview`、`school` 和 `term` 的管理页书签。登录后会核对原学校和学期。书签范围失效时，由管理员重新选择。停办后，当前学期从 Console「学校总览」查看，指定学期从「班级与教务 → 学期管理 → 选中学期 → 查看诊断」进入。

需要随浏览器故障包一起核对学校情况时，登录后打开「设置 → 故障诊断」，勾选「附加学校管理总览」，再选择学校和学期。点击「下载诊断包」会重新核验访问权限并读取所选学期的总览。日常只需浏览器记录时，直接下载即可。

#### 学校审计导航试点

仅在运维显式打开下文的旧网页兼容后，审计导航试点才生效。站点可在版本 `1` 声明中设置 `"adminAuditNavigationPilot": true`，或在构建时设置 `VITE_ADMIN_AUDIT_NAVIGATION_PILOT=true`。这会把「审计记录」移到「网页版兼容」。书签及查询仍遵循原权限和栏目停办状态。删去试点字段或改为 `false` 并刷新，即可恢复该兼容栏目原导航。

#### 网页学校管理默认入口

升级新版网页后，全部 13 个旧学校管理栏目默认关闭。首页角色卡、教师账号菜单、设置、已初始化的 `/setup` 管理按钮和旧 `/classworks-admin` 书签都可找到 Windows 管理端。本站发行清单及 ZIP 核对成功时可以下载，否则页面给出已安装管理端和向学校获取的去向。旧声明、旧试点开关、旧 KV、旧包或声明读取失败都维持默认关闭。旧书签可保留原学校和学期编号。老师、学生、网页及原生大屏日常使用照常。

`/setup` 的初始化和迁入继续可用。需要网页登录或通过服务器恢复密钥重置本地 OWNER PIN 时，从引导页选择「管理员登录与 OWNER 恢复」。管理 OAuth 的固定回跳仍为 `/classworks-admin`。已登录的本人可进入原学校、原学期查询未决操作。浏览器只查询原回执或现状。暂时查不到本人身份时可从引导页重新核对。此次默认变化无需数据库迁移。

如果复核确认发行清单或 ZIP 已下架，页面会丢弃原清单。重新发布清单和 ZIP 后，可在原页点「重新检查 Windows 管理端」，核对完成后再下载。

#### 运维显式恢复旧网页管理

确需临时恢复时，由运维设置 `VITE_ADMIN_LEGACY_MANAGEMENT_ENABLED=true`，或在网关提供的版本 `1` 声明中显式设置布尔字段 `"adminLegacyManagementEnabled": true`。声明的 `apiBaseUrl` 必须和网页实际 KV 一致，同源可用 `null`。浏览器页面没有自行启用兼容的开关。该设置影响该前端服务的所有学校。

已经启用兼容的站点可沿用旧 `adminRetiredSections` 数组，只保留所需的开放栏目。启用兼容后，数组留空会恢复整套旧管理页。仍希望四个常规入口先显示桌面指引时，同时设置 `adminManagementHandoffPilot: true` 或 `VITE_ADMIN_MANAGEMENT_HANDOFF_PILOT=true`。在兼容模式下，下载失败也会重新核对哪些网页栏目确实可办及原校权限。

将设置放入用于重建的站点环境文件。两种 Compose 部署都使用后端仓的 `deploy/.env.production`，静态前端单独构建可用 `.env.production.local`。单独构建 Docker 镜像时用同名 `--build-arg`。例如显式恢复其他旧栏目，同时保持学生名单与审计停办：

```dotenv
VITE_ADMIN_LEGACY_MANAGEMENT_ENABLED=true
VITE_ADMIN_MANAGEMENT_HANDOFF_PILOT=true
VITE_ADMIN_RETIRED_SECTIONS=students,audit
```

构建会把逗号分隔的栏目 ID 写入原部署声明。留空表示各栏目照常开放。未知 ID 会报构建错误，两个管理入口试点开关仍分别生效。已有由网关提供的同路径部署声明可继续使用，由站点维护那一份内容。直接改 `dist` 或容器内生成的声明会在替换前端时丢失。

调整后只重建并更新前端服务。独占网关模式执行 `docker compose --env-file deploy/.env.production up -d --no-deps --build frontend`。共享网关模式在 `up` 前加 `-f docker-compose.shared.yml`。兼容模式下要恢复一个已停办栏目，可从名单删除该 ID，并从原学校书签核对。要回到新版默认，删除新兼容变量或设为 `false`，再重建并刷新。若由网关提供声明，更新那份声明后刷新即可。

| 值 | 启用条件 |
| --- | --- |
| `audit`、`students` | 审计记录、学生名单。用 NPEduConsole 0.1.6 或以上验证同一学校与对应学期。 |
| `npep-seating` | 自习座位表。0.1.6 可用，先验证发布、换图、撤回和同班逐屏状态。 |
| `npep-study` | 自习监测。先把 0.1.7 或更新的稳定版 ZIP 与同批 `console-release.json` 放入本站 `/downloads/npeduconsole/`，并用发行 EXE 验证日常/考试筛选和报告翻页。本站没有可用的新版发行清单与文件，或只提供 0.1.6 时，这一项继续使用网页；可独立停办座位表。 |
| `organization` | 高级组织批量导入。先应用 KV 迁移 `20261124010000_term_details_receipts`，部署新版 KV，再发布 0.1.8 或以上稳定版 ZIP 和同批清单。网页只有从本站实际 KV 读到已完成初始化和 `supportsOrganizationRetirement: true` 才停办。旧 KV、旧包或尚未建校时继续提供网页。 |
| `migration` | 源端服务器迁移。源 KV 须完成初始化并返回 `supportsSchoolMigrationExport: true`，本站须有 0.1.8 或更新的稳定版 ZIP 与同批清单。先升级 KV 和网页，验收实际源服导出与目标服恢复后再加 `migration`。本次不新增数据库迁移，旧库需先具备既有学校管理授权和 `20261122120000_school_transfer_boundary`。 |
| `terms` | 学期运维。先应用既有 `20261122123000_term_activation_rounds`、`20261124010000_term_details_receipts` 及其前置迁移，再部署新版 KV 和网页，放置 0.1.8 或更新的稳定版 ZIP 与同批清单。本站实际 KV 已完成初始化、返回 `supportsDesktopTermManagement: true` 且本站发行件可用时才停办。旧 KV 或缺少配套发行件时保留网页入口。 |
| `accounts` | 账号与管理员。先核对已应用既有 `20261122100000_school_management_authority`，升级 KV 和网页，再发布 0.1.9 或更新稳定版 ZIP 与同批清单。实际 KV 已完成初始化、返回 `supportsDesktopManagementAccounts: true` 且本站发行件可用时才停办。旧 KV 或旧包使用网页兼容入口。 |
| `structure` | 组织与班级。实际 KV 须已完成初始化、返回 `supportsDesktopStructure: true`，本站须提供 0.1.10 或更新的稳定版 ZIP 与同批清单。此次无新增数据库迁移，能力检查依赖既有 `20261122050000_grade_teaching_plan_receipts` 和 `20261122133000_class_subject_rule_receipts`。旧 KV、旧包或发行件不可用时保留网页。 |
| `teachers` | 教师分配、岗位联动规则及作业快捷词。实际 KV 须已完成初始化、返回 `supportsDesktopTeacherAllocation: true`，本站须提供 0.1.11 或更新的稳定版 ZIP 与同批清单。此次无新增数据库迁移，依赖既有 `20261122070000_school_teacher_allocation_receipts`、`20261122090000_school_homework_settings_receipt` 和 `20261122130000_school_staff_policy_receipts`。 |
| `screens` | 大屏设备及快捷截止时间。实际 KV 须已完成初始化、返回 `supportsDesktopScreenDutyHistory: true`，本站须提供 0.1.11 或更新的稳定版 ZIP 与同批清单。此次无新增数据库迁移，依赖既有 `20261122080000_classroom_screen_management`、`20261122090000_school_homework_settings_receipt` 与 `20261122123000_term_activation_rounds` 及其前置迁移。 |
| `npep-devices` | 大屏互联。先部署新版 KV，核对 NPEP 部署已启用、数据库已应用既有学校设备策略与现场处置迁移，确认已开通 KV 返回 `supportsDesktopDeviceConnections: true`。部署新版网页及同站 0.1.12 或更新稳定 ZIP 与同批清单，通过实包验收后才加入名单。本次无新增数据库迁移。 |
| `overview` | 管理总览。已开通 KV 须返回 `supportsDesktopManagementOverview: true`，同站须提供可验证的 0.1.13 或更新稳定 ZIP 与同批清单。先升级 KV，再部署网页和发行件，通过当前及指定学期的实际桌面验收后再加入名单。能力核对需要现有网页值守、设备报告、师资与学期轮次结构。同站 NPEP 未启用时仍可核对总览。本次无新增数据库迁移。 |

在显式兼容模式中，名单里满足下表条件的栏目从宽窄菜单移除。审计停办时也从「网页版兼容」移除。原书签、网页登录与固定 OAuth 回跳沿用同一路径。`npep-noise` 对应自习监测，`npep` 对应大屏互联。已登录的原学校 OWNER 或 ADMIN 可以核对书签范围及 Console 去向。仅停办座位表时，开放的监测报告和照片仍使用共用班级目录。声明无效、超时或与 KV 地址不一致时，网页维持默认关闭。

`npep-devices` 停办后，从 Console「教室设备 → 大屏互联」办单屏与批量预授权、短码审批和采集设备策略。教室现场继续用 NPEduTools 确认与上报。若网页自习监测仍开放，其「报告与照片」可独立搜索和翻页选择设备。移除 `npep-devices` 并刷新可单独恢复大屏互联，旧 KV、未启用 NPEP 和旧发行件可沿现有兼容入口。保留网页大屏签发配对码、原生配对和设备 API。

`overview` 停办后，无明确栏目或范围的网页登录进入「学校管理办理入口」。若还有开放项目，可按原校继续从网页办理。十三项均实际停办时，入口改为提供 Console 与浏览器故障诊断，旧书签继续说明原范围及相应去向。尚未建校的合法初始化、独立启用的网页审计兼容、本人尚待核对的旧学期操作仍循各自条件办理。`/setup`、登录前 OWNER 恢复、固定 OAuth 回跳、已绑定网页大屏的临时退出规则及设置里的可选总览附件继续可用。配套 KV 未确认、旧包或缺包时保留网页总览。移除 `overview` 并刷新可独立恢复。

回退一个栏目只从数组删掉对应项；全部回退可填 `[]` 或删除字段。让正在编辑名单、座位表、自习策略或组织文件的管理员先保存或取消更改，再重新打开页面，检查站点声明已经更新。回退 `audit` 时原有 `adminAuditNavigationPilot` 仍按自身开关生效。保留 `/classworks-admin`、首次配置 `/setup` 的快速和完整流程、原管理 API、设备互联及现场配对。自习报告和座位表沿用与现有配套 KV 的接口。

`migration` 仅停办源服务器的网页版导出。书签按学校 ID 核对，旧链接只有学期时先明确选校。源端可从 Console 左栏进入「学校迁移」。空白目标仍可在 `/setup` 预检、迁入、核对回执并完成初始化，或从 Console 登录页进入「首次配置学校服务器」。旧包、旧 KV 和移除 `migration` 后的网页办理仍按其原契约。让正在验证或下载的管理员先完成办理，再刷新核对回退。

`terms` 停办后，原学期书签显示核对过的学校和学期，办理入口为 Console「班级与教务 → 学期管理」。旧链接只有学期编号时，先明确选择学校，再核对该学期。已开通学校没有任何学期时，可在 Console 建立空白草稿；仅有归档学期时，可直接重新启用原学期或以其为来源建草稿。配套条件不足时，旧 KV 的「暂无启用学期」待办仍可进入同校网页办理，网页按原链接保留明确指定的复制来源。移除 `terms` 并刷新可单独恢复网页。刷新前请先处理未保存的复制或启用选择。状态写入回包中断时按本人原编号查询，需重试则先返回原学期；旧复制接口没有本人回执时，只核对服务器现状。

`accounts` 只停办已登录后的管理栏目。旧书签的 `school` 和 `account` 按原编号核对，账号是学校范围，无需学期。登录前所有者恢复、固定 OAuth 回跳和 `/setup` 继续可用。先让正在办理的管理员交付或清除当前临时 PIN，再加入 `accounts`；移除该项并刷新可单独恢复。教师批量凭据另循教师分配入口。本次无新增数据库迁移。

`structure` 只停办「组织与班级」。书签按原学校和学期核对，含原教学空间、科目或教师编号的链接会保留这些对象。原对象缺失时请回总览核对。桌面从「班级与教务 → 学期管理 → 教学安排与师资」办理，也可从总览的班科冲突直达。首次启用前先确认原网页的组织、任课和教师登录策略草稿已妥善处理。移除 `structure` 并刷新可单独恢复网页。

`teachers` 从 Console「班级与教务 → 教师账号 → 批量导入与分配」办理账号、直接访问与待认领邀请，从「作业录入设置 → 快捷词」维护快捷词。仍可单独撤销登录方式切换前的邀请或收回停用普通教师的直接访问；已有任课、职责按原规则保留。初始 PIN 可从当次写入结果交付，旧 PIN 重导时保留旧凭据。旧 KV 书签在同校同学期可继续网页办理。让管理员先处理现有快捷词草稿及未确认写入，再修改声明。移除 `teachers` 并刷新可恢复这一栏。

`screens` 从 Console「教室设备 → 大屏账号与值守」办理。用原学期、班和绑定编号核对同班多屏；已归档的屏可在目录里查看。学期启用后尚待安排的屏走本次启用轮次，快捷截止时间在「作业录入设置」。旧 KV 或旧包仍可从原学校、原学期的网页书签办理。保留「大屏互联」和现场配对。确认旧页的大屏表单和截止时间草稿已处理后再启用，移除 `screens` 并刷新可独立恢复。两栏都可在升级既有数据库、部署 KV 与网页、发布配套发行件并按校验收后分别加入声明。

### 3.5 上线验收

```bash
curl -fsS https://cs.example.com/check
curl -fsS https://cs.example.com/ready
```

- `/check` 成功：Node.js 进程存活；
- `/ready` 成功：后端可正常查询 PostgreSQL；
- `/metrics` 需要 `Authorization: Bearer <METRICS_TOKEN>`，不应作为公开监控页。

浏览器还应验证：

1. 首页和 `/setup` 刷新后不会出现 404；
2. 教师能够登录、发布作业和通知；
3. 学生能够选班、查看作业并使用本地完成标记；
4. 大屏账号能够绑定并在刷新后保持登录；
5. 两个浏览器之间能实时收到作业和通知变更；
6. 麦克风选择、噪音监测和浏览器通知权限在 HTTPS 下正常；
7. 浏览器开发者工具中没有持续的 API、Socket.IO 或 Service Worker 错误。

### 3.6 共享服务器模式（已有统一网关）

如果服务器的 80/443 已由公共 Caddy、Nginx 或面板网关占用，不要启动项目内置 Caddy。编辑 `deploy/.env.production`：

```dotenv
DEPLOY_MODE=shared
CLASSWORKS_DOMAIN=newfires.top
VITE_DEFAULT_KV_SERVER=https://api.newfires.top
CORS_ALLOWED_ORIGINS=https://newfires.top
SHARED_BACKEND_PORT=13000
SHARED_FRONTEND_PORT=13080
```

验证并启动应用容器：

```bash
pnpm run deploy:check
pnpm run deploy:shared:config
pnpm run deploy:shared:up
```

共享模式只绑定以下宿主机回环地址：

- `127.0.0.1:13000` → 后端 API 与 Socket.IO；
- `127.0.0.1:13080` → 前端静态站点；
- PostgreSQL 不映射宿主机端口。

将后端仓库中的 `deploy/Caddyfile.shared.example` 或 `deploy/nginx.shared.conf.example` 合并到服务器现有网关：`newfires.top` 整站转发到前端，`api.newfires.top` 整站转发到后端。修改域名或端口时也要同步修改网关配置。后端会使用 `CORS_ALLOWED_ORIGINS` 同时限制 HTTP API 与 Socket.IO 的浏览器来源。

此模式下不要再执行普通的 `pnpm run deploy:up`。设置 `DEPLOY_MODE=shared` 后，备份、恢复、升级和回滚脚本也会持续使用共享服务器 Compose，不会在后续维护时重新启动项目内置 Caddy。

## 4. 多服务器部署

### 4.1 推荐拓扑

```text
互联网
  │ HTTPS
  ▼
网关服务器（Caddy）
  ├──> 前端服务器（Nginx :8080）
  └──> 后端服务器（Node.js :3000）
                           │
                           └──> 数据库服务器（PostgreSQL :5432）
```

也可以将 Caddy 与前端放在同一台网关服务器上，形成两机结构：

- 服务器 A：Caddy + 前端；
- 服务器 B：后端 + PostgreSQL。

三机结构隔离性更好；两机结构更容易维护。学校规模不大时，没有必要仅为了“看起来高可用”而强行拆分。

### 4.2 服务器间网络

服务器之间应通过以下任一方式通信：

- 云厂商 VPC/内网；
- WireGuard 等点对点加密网络；
- 已有的可信内部网络。

建议使用固定私网地址，例如：

| 服务 | 示例私网地址 | 允许访问者 |
| --- | --- | --- |
| 网关/前端 | `10.20.0.10` | 公网 80/443 |
| 后端 | `10.20.0.20:3000` | 仅网关 |
| PostgreSQL | `10.20.0.30:5432` | 仅后端和备份主机 |

即使使用云防火墙，也应让服务只绑定私网地址。不要仅依赖 PostgreSQL 密码保护公网端口。

### 4.3 数据库服务器

可使用受支持的 PostgreSQL 17 托管实例，也可以自行运行 `postgres:17-alpine`。数据库连接串示例：

```dotenv
DATABASE_URL=postgresql://classworks:<密码>@10.20.0.30:5432/classworks?schema=public
```

要求：

- 仅允许后端和备份主机连接；
- 数据库、用户和编码在首次启动前确定；
- 跨公网或不可信网络时必须启用 TLS，并在连接串中使用合适的 `sslmode`；
- 备份存放在数据库服务器之外，不能只保存在同一块磁盘。

如数据库运行在 Docker 中，应将数据目录放入持久卷，并把端口绑定到明确的私网 IP，而不是 `0.0.0.0:5432`。

### 4.4 后端服务器

在后端仓库构建镜像：

```bash
cd /opt/npclassworks/NPClassworksKV
docker build -t npclassworks-backend:v1.0.0 .
```

准备仅部署用户可读的 `backend.env`：

```dotenv
NODE_ENV=production
PORT=3000
TRUST_PROXY=1
DATABASE_URL=postgresql://classworks:<密码>@10.20.0.30:5432/classworks?schema=public
BASE_URL=https://cs.example.com
FRONTEND_URL=https://cs.example.com
JWT_ALG=HS256
JWT_SECRET=<随机强密钥>
REFRESH_TOKEN_SECRET=<另一随机强密钥>
ACCESS_TOKEN_EXPIRES_IN=15m
REFRESH_TOKEN_EXPIRES_IN=180d
METRICS_TOKEN=<随机强密钥>
BOOTSTRAP_SETUP_KEY=<一次性初始化密钥>
ALLOW_OAUTH_BOOTSTRAP=false
```

示例 Compose 文件：

```yaml
services:
  backend:
    image: npclassworks-backend:v1.0.0
    restart: unless-stopped
    env_file: ./backend.env
    ports:
      - "10.20.0.20:3000:3000"
```

启动并检查：

```bash
docker compose up -d
docker compose ps
curl -fsS http://10.20.0.20:3000/ready
```

镜像入口会自动执行 Prisma 生产迁移。多副本部署时，应先用单独的迁移任务完成迁移，再逐批启动应用副本，避免多个新容器同时承担迁移职责。

`TRUST_PROXY=1` 适用于“网关直接反向代理到后端”的一层代理结构。如果前面还有 CDN 或额外代理，应按真实链路配置并限制可信来源，不要无条件增大该值。

### 4.5 前端服务器

前端的后端地址在构建时写入。单域名部署可留空并使用当前站点；前后端分离时设置后端公开域名：

```bash
cd /opt/npclassworks/NPClassworks
docker build \
  --build-arg VITE_DEFAULT_KV_SERVER=https://cs.example.com \
  -t npclassworks-frontend:v1.0.0 .
```

生产构建还应保持 `VITE_ENABLE_ANALYTICS=false`（默认值）。这样不会加载 Clarity 和 FingerprintJS；只有学校明确同意采集访问分析数据时才应主动改为 `true`。

正式发布后端前，可在 `NPClassworksKV` 目录执行：

```bash
pnpm run test:release
```

该命令先运行普通测试，再启动一个隔离的临时 PostgreSQL 17，执行正式数据库迁移与集成测试，最后自动销毁测试容器和数据卷；不会连接调试库或生产库。

示例 Compose 文件：

```yaml
services:
  frontend:
    image: npclassworks-frontend:v1.0.0
    restart: unless-stopped
    ports:
      - "10.20.0.10:8080:80"
```

若 Caddy 与前端同机，可以绑定到 `127.0.0.1:8080:80`。

前端 Nginx 配置已经处理 SPA 回退和 PWA 缓存：带哈希的静态资源长期缓存，`index.html` 和 Service Worker 不长期缓存。不要用普通静态文件服务器覆盖仓库内的 `deploy/nginx.conf`，除非同步保留这些规则。

### 4.6 网关服务器

Caddy 示例：

```caddyfile
cs.example.com {
    encode zstd gzip

    @retired {
        path /kv /kv/* /apps /apps/* /devices /devices/* /auth /auth/* /auto-auth /auto-auth/*
    }

    handle @retired {
        respond "Classworks 1 API has been retired" 410
    }

    @backend {
        path /api /api/* /accounts /accounts/* /socket.io /socket.io/* /check /ready
    }

    handle @backend {
        reverse_proxy 10.20.0.20:3000
    }

    handle {
        reverse_proxy 10.20.0.10:8080
    }

    header {
        -Server
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        Referrer-Policy "strict-origin-when-cross-origin"
        Permissions-Policy "camera=(), geolocation=(), payment=()"
    }
}
```

Caddy 会自动处理 Socket.IO 的 WebSocket 升级。`/metrics` 默认不在上例的公网转发列表中；应由监控服务器通过私网读取。如果确需经公网网关转发，仍必须携带 Bearer Token，并建议再增加来源 IP 限制。

完成后从公网验收统一域名，而不是只测试每台服务器：

```bash
curl -fsS https://cs.example.com/check
curl -fsS https://cs.example.com/ready
```

## 5. 备份与恢复

### 5.1 单服务器

仓库脚本会生成 PostgreSQL 自定义格式备份、SHA-256 校验文件和版本元数据：

```bash
cd /opt/npclassworks/NPClassworksKV
bash deploy/backup.sh --label manual
sudo bash deploy/install-backup-timer.sh
```

默认每日 03:30 备份，保留 14 天。应定期把 `deploy/backups` 同步到另一台服务器或对象存储，并实际演练恢复。

恢复会替换当前数据库，执行前会再创建一份安全备份：

```bash
bash deploy/restore.sh deploy/backups/<备份文件>.dump --yes
```

不要执行 `docker compose down -v`，它会删除 PostgreSQL 和 Caddy 的命名卷。

### 5.2 多服务器

现有 `deploy/backup.sh` 和 `deploy/restore.sh` 假设 PostgreSQL 是同一个 Compose 项目中的 `postgres` 服务，**不能直接用于远程数据库**。

多服务器部署应在数据库主机或专用备份主机上使用 `pg_dump --format=custom`，并至少保存：

- 数据库备份文件；
- SHA-256 校验值；
- 备份时间；
- 前后端 Git 提交或镜像标签；
- 数据库迁移版本。

建议同时具备：

- 每日逻辑备份；
- 云磁盘或数据库快照；
- 异地副本；
- 定期恢复演练。

恢复时先停止后端写入，再恢复数据库，最后启动单个后端实例验证 `/ready`。不要在仍有多个后端副本写入时直接替换数据库。

## 6. 升级与回滚

### 6.1 单服务器

升级脚本要求前后端仓库同级、工作区干净，并且两个仓库中存在相同的目标 Git 标签：

```bash
cd /opt/npclassworks/NPClassworksKV
bash deploy/upgrade.sh v1.0.1
```

脚本会先备份数据库、保留当前前后端镜像，再构建并启动新版本。

联动升级会核对 KV 的就绪响应、前端入口、入口脚本和 Service Worker。支持发布标记的前端还会核对实际运行的 Git 提交，检查失败时使用部署命令已有的应用回退设置。公开站点的 GitHub Actions 另从站外用浏览器验证网页提交、KV 地址、学校目录和实时连接。首次启用这套检查时，先完成 KV 部署脚本的升级，再通过 Web 仓发布前端，让新脚本能把前端提交传入构建。

仅回退应用镜像和代码：

```bash
bash deploy/rollback.sh
```

同时恢复升级前数据库：

```bash
bash deploy/rollback.sh --restore-database --yes
```

数据库迁移不保证向下兼容。只有确认新数据库结构兼容旧后端时，才可仅回退应用。

### 6.2 多服务器

现有 `upgrade.sh` 和 `rollback.sh` 面向单机联合 Compose，不能跨多台服务器自动编排。多服务器建议按以下顺序升级：

1. 记录当前前端、后端镜像标签和 Git 提交；
2. 创建数据库备份并校验；
3. 在维护窗口执行数据库迁移；
4. 启动一个新后端实例，验证 `/check` 和 `/ready`；
5. 逐批替换其余后端实例；
6. 更新前端；
7. 从公网完成教师、学生、大屏和实时同步冒烟测试；
8. 保留上一组镜像和备份，直至观察期结束。

前后端技术上可以使用独立版本号，但生产部署应记录一组经过联调的兼容版本。当前项目使用相同发布标签最容易排查问题。

## 7. 高可用与扩容注意事项

- **网关**：可由已有负载均衡器或两台网关承担，但证书、配置和健康检查必须一致。
- **前端**：静态且无状态，可直接水平扩容。
- **后端**：HTTP 可水平扩容；Socket.IO 多实例前必须确认房间事件具有共享适配器或粘性会话方案。未完成该配置前，建议只运行一个后端实例。
- **数据库**：优先使用可靠的托管 PostgreSQL 或成熟的主备方案，不要自行拼装未经演练的“双主”。
- **文件与状态**：数据库、备份和证书不得依赖容器可写层。
- **时间同步**：所有服务器启用 NTP，避免令牌、审计时间和通知计划偏移。

## 8. 日常运维

建议至少监控：

- 公网首页、`/check` 和 `/ready`；
- 后端 5xx、延迟和重启次数；
- Socket.IO 连接异常；
- PostgreSQL 连接数、磁盘和备份结果；
- 网关证书续期；
- 服务器磁盘、内存和系统时间；
- 大屏端离线、同步积压和值守异常。

常用单机命令：

```bash
docker compose --env-file deploy/.env.production ps
docker compose --env-file deploy/.env.production logs --tail=200 backend
docker compose --env-file deploy/.env.production logs --tail=200 caddy
systemctl status npclassworks-backup.timer
journalctl -u npclassworks-backup.service --since today
```

## 9. 常见问题

### 域名能打开，但登录或实时同步失败

检查网关是否完整转发 `/accounts`、`/api` 和 `/socket.io`。C1 的 `/kv`、`/apps`、`/devices`、`/auth`、`/auto-auth` 已退役，网关应直接返回 HTTP 410。

### `/check` 正常而 `/ready` 失败

后端进程存在，但数据库不可用。检查 `DATABASE_URL`、数据库防火墙、PostgreSQL 用户权限和迁移日志。

### 浏览器仍显示旧版本

先确认新前端镜像已部署，再等待 Service Worker 更新并刷新页面。不要给 `index.html`、`sw.js` 或注册脚本配置长期缓存。

### Caddy 无法签发证书

检查 A/AAAA 记录、80/443 入站规则、是否存在错误 IPv6 记录，以及端口是否被其他服务占用。

### 多服务器内网偶发断连

检查私网 MTU、NAT 空闲超时、WireGuard keepalive、网关到后端的超时配置和服务器时间同步。Socket.IO 长连接比普通页面请求更容易暴露这些问题。

## 10. 上线检查表

- [ ] 域名仅指向实际可用的 IPv4/IPv6 网关
- [ ] 公网未开放后端 3000 和数据库 5432
- [ ] 所有生产密钥随机、互不相同且未提交 Git
- [ ] `ALLOW_OAUTH_BOOTSTRAP=false`，除非明确需要旧兼容流程
- [ ] `/check` 和 `/ready` 均通过
- [ ] 完成学校 OOBE、管理员恢复信息留存
- [ ] 教师、学生和大屏三端冒烟测试通过
- [ ] 作业、通知和 Socket.IO 实时同步通过
- [ ] PWA、通知和麦克风权限在 HTTPS 下通过
- [ ] 自动备份已运行并产生有效校验文件
- [ ] 备份已有服务器外副本，并完成至少一次恢复演练
- [ ] 已记录本次部署的前端、后端和数据库版本
- [ ] 已准备可执行的升级回滚窗口与负责人
