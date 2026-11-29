# 公开站静态发布验收

`newfires.top` 提供静态网页，浏览器通过 HTTPS 和 Socket.IO 访问 `api.newfires.top`。仓库里的签名升级代理和 Compose 工作流供它们各自的部署环境使用。公开站运维应先核对实际上传入口、站点切换方式和当前 KV 版本。

## 1. 构建并封存候选

在准备发布的 Web 提交上运行 **NPClassworks public static release** 的 `prepare`，输入要配套运行的完整 `backend_sha`，以及上一版静态归档的 Actions run ID、完整 Web SHA 和归档名。先确认它确实是当前线上产物的留档。手动任务用该 Web/KV 对运行合同和 PostgreSQL 联调，然后用公开域名的 Vite 配置构建一次。浏览器检查从归档解出的文件，全部通过后 Actions 产出 `npclassworks-static-files`，包含 `dist.tgz` 和 `release.json`。

- 手机视口从公开站加载作业板，使用原学校和班级选择。独立 API 同时通过 HTTP 和 Socket.IO。
- 测试将学校列表临时换成同一份静态入口 HTML，保留 HTTP 200，门禁必须判失败。
- 有上一版归档时，旧页面先用自己的 Service Worker 打开，离线保存一笔待发作业和一份独立草稿。同一个浏览器上下文安装新版，在断网状态使用「立即刷新」。恢复联网后核对原请求只写一次。
- 上一版归档缺失时，`prepare` 直接失败。独立的 `baseline` 只产出冷启动留档 `npclassworks-static-baseline`，无法用于 `verify-live`。接入已有站点时先请发布端提供当前实际静态归档，确认其来源并建立首份上一版记录。重新用旧源码构建只适合故障复现，无法代替实际发布件。

保留 Actions run ID、Web 和 KV SHA、归档 SHA-256，以及上一版归档。归档摘要用于保证验收和上传的是同一份文件，可信来源是相应提交的 GitHub Actions 成功运行。SHA-256 本身无法证明是谁发布了该文件。

## 2. 按公开站现有入口切换

从成功的 Actions run 取得归档和清单，在上传端先运行以下校验。通过后将解出的整份目录交给已确认的静态发布工具，并保留当前站点目录及其版本记录，供必要时恢复。只在确认线上运行的 KV 与候选配套时切换。

```sh
node scripts/static-release.mjs verify dist.tgz release.json <完整-Web-SHA>
```

应先暂存到独立目录，再由实际发布工具做一次整体切换。入口、连接诊断、部署声明及 Service Worker 应立即重新验证缓存。已有长期缓存的带哈希资源可按当前站点策略保留，避免仍在运行的旧页面请求失败。

## 3. 切换后从站外验收

发布后运行同一个工作流的 `verify-live`，输入**刚才使用的** Actions run ID 与 Web SHA。脚本重新验证归档摘要，再比对真实网站的入口、Service Worker 和主要资源的 SHA-256，检查缓存响应头，并通过 Chromium 验证实际 KV 地址、HTTP、学校列表结构和 Socket.IO。该步骤只读。仓库没有绑定正式站的静态上传与切换入口，运维仍通过现有发布工具完成切换。

若切换后的检查失败，保留本次证据并暂停下一次发布。确认当前线上仍是失败候选、上一份目录仍与现行 KV 兼容后，通过同一静态发布入口恢复上一份目录，并再次从站外验证。网页回退不还原数据库。自托管同域路由和 Compose 自有验收继续使用各自的部署入口。
