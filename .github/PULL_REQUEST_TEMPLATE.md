## 动机 / 背景

<!-- 为什么做这个改动？解决什么问题？关联的 Issue 号（如 closes #123） -->

## 改动内容

<!-- 清晰列出改动点，按模块分组 -->

## 验证方式

<!-- 如何验证：启动方式、测试命令、手工步骤、截图等 -->

- [ ] 后端 `npm test` 通过
- [ ] 前端 `npm run build` 通过
- [ ] 用默认账号跑通相关接口 / 页面

## 数据兼容与迁移

<!-- 是否涉及数据结构变更？如有，请附 backend/migrations/ 迁移脚本，勿依赖 seed -->

## 检查清单

- [ ] 遵循 Conventional Commits 提交规范
- [ ] 未引入硬编码密钥 / 口令（走环境变量或 IntegrationConfig）
- [ ] 金额字段使用 DECIMAL，未用浮点
- [ ] 新增模型如需归属已补 groupId/ownerId 并在 crudController 启用 scoped
- [ ] 新增对接走适配器协议（{code,name,send,query}）
- [ ] 文件上传相关改动已通过扩展名白名单与路径校验
