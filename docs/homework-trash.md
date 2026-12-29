# 作业删除与当日回收站

## 使用

- 大屏在「修改 → 删除作业」操作，在「更多 → 作业回收站」找回。仅支持本绑定录入且未由教师编辑或确认的本班独立作业，共享走班组请交给教师。大屏只列举本绑定删除的条目。
- 教师在「发布管理 → 发布操作 → 删除作业」选择一个班组。在「发布管理 → 作业回收站」按权限查看和恢复。原有「撤回」仍针对整条发布。
- 北京时间删除次日 00:00 到期。恢复回原日期。同一发布仍有其他班使用时，恢复出单独的记录。恢复时原发布或同日同科作业发生变化，需要逐条核对后确认。正在核对时再次发生变化，需重新核对。完全重复的作业由服务端拒绝。
- 删除和恢复只在线执行。没有有效回执时，浏览器仅保存请求号和识别范围。重新打开时查询原请求，不自动补发。查不到回执时，核对服务器上的作业后再结束查询。其他离线设备需重新联网刷新。

## 联验

先为隔离的 NPClassworksKV 应用回收站迁移并生成 Prisma 客户端。使用 tests/fullstack 的一次性空 PostgreSQL 库，每轮换用新的空库，或使用测试脚本管理的临时容器。可用 CLASSWORKS_BACKEND_ROOT 指定配套 KV 工作树。

1. 默认关闭 HOMEWORK_TRASH_ENABLED，执行 `pnpm test:e2e:fullstack tests/fullstack/homework-trash.spec.js`，验证旧环境隐藏入口。
2. 在隔离环境将 HOMEWORK_TRASH_ENABLED 设为 true，执行 `pnpm test:e2e:fullstack tests/fullstack/homework-trash.spec.js tests/fullstack/homework-reuse.spec.js`，验证大屏、教师、学生、历史复用与弱网分支。两组按开关互斥。
3. 同一测试绑定使用班笺移入、网页恢复，再反向操作。核对回执、空板、学生作业板及自习展示。跨午夜拒绝和清理任务由 KV 的 tests/homeworkTrash.integration.test.js 单独验证。

生产开关、数据库迁移和客户端发行单独安排。
