# Microsoft Store PWA 上架流程

## 仓库内自动化

1. 在 GitHub Actions 手动运行 `PWA Store Build`。
2. 确认 `production_url` 是最终公开 HTTPS 地址，例如 `https://newfires.top/`。
3. workflow 会执行 `pnpm run build:store`，生成并校验 `dist/manifest.webmanifest`、`dist/sw.js`、图标、截图和 HTML PWA hint。
4. 下载 `classworks-pwa-dist` 和 `microsoft-store-handoff` artifacts，作为 PWABuilder 或 Partner Center 提交前的构建记录。

## 提交到 Microsoft Store

1. 确保生产站点已部署最新构建，并可通过 HTTPS 访问。
2. 使用 PWABuilder 或 Microsoft Partner Center 指向生产 URL。
3. 填写商店资料：应用分类、年龄分级、隐私政策、支持链接、截图和发布者信息。
4. 如果 manifest、图标、service worker 或公开资源有变更，重新运行 `PWA Store Build`。

## 本地校验

```bash
pnpm run build:store
```

该命令会先刷新音频资源清单，再构建 Vite 应用，最后执行 PWA 构建校验。

## 验收安装与更新

- 构建校验读取实际生成的 `sw.js`，对预缓存 URL 去重。原始文件预算为 2.5 MiB，逐文件 gzip 估算预算为 1 MiB。图片和 WOFF2 按原大小计，不含响应头、Worker 本身和后续按需下载。
- 图标字体单独限制在 64 KiB。请在 `src` 中使用完整的 `mdi-…` 名称，条件分支也分别写全。构建会收集 Vuetify 内置别名，未知图标名会导致构建失败。
- 保留作业板、设置、录入和学校管理入口的离线启动资源。旧网页管理和设备配置面板首次打开需要网络。业务接口与登录结果不写入 Service Worker 缓存。离线启动不保证能读取最新作业或验证教师身份。
- 运行 `pnpm exec playwright test publication.spec.js --grep "PWA|offline"`，检查旧标签页进入懒加载面板、未保存草稿、离线重载、待上传队列、退出账号和按需资源。测试使用两份本地生产构建与隔离的模拟接口。
