# OpenAI 模型目录更新

Minerva 沿用当前 Pi Core 的请求与登录实现。`openai` 使用 API Key 和 `openai-responses`；`openai-codex` 使用 ChatGPT 登录和 `openai-codex-responses`。两者的模型列表、地址和鉴权保持独立。

## 模型配置从哪里来

1. Pi 原有的生成目录提供基础模型配置。
2. `vendor/pi-core/packages/ai/src/providers/openai-latest.json` 补充生成目录缺少的 GPT-6 模型，确保离线和首次启动也能注册这些模型。已有生成条目优先。
3. Web 列出模型、启动会话时，通过 Pi 原生机制同步已配置鉴权的 OpenAI 厂商公开目录，写入原有的 `models-store.json` 缓存。
4. `models.json` 的用户地址和模型覆盖规则仍由 Pi 原有合并逻辑处理，自动同步不会改写该文件。

当前补充 `gpt-6-astra`、`gpt-6-luna`、`gpt-6-sol`、`gpt-6.1-sol`。这些是客户端注册条目；实际可用性仍由账号与接入渠道决定。

## 自动刷新行为

每个 Agent 目录、每个 OpenAI 厂商共享刷新任务，成功后四小时内复用缓存，失败后等待一分钟再尝试。网络阶段最多等待五秒，失败时保留本地模型。同一个运行时的刷新串行执行，避免 Pi 的缓存读取取消正在执行的网络刷新。`PI_OFFLINE` 设置时只使用本地目录和缓存。

已有会话选择未加载的模型时，会先恢复缓存、必要时触发刷新，再进行切换。这个过程不重建会话或清空消息。

## 更新随项目交付的配置快照

在 Minerva 根目录执行：

```powershell
node scripts/update-openai-catalog.mjs
node scripts/sync-openai-runtime.mjs
```

第一条命令读取公开的 Pi 模型目录并验证两种 OpenAI 协议的配置；不读取模型账号凭证。第二条命令只同步这次涉及的三个模块和配置快照到 vendored `dist` 和本地安装副本；不会升级整套 Pi Core。完成后重新启动 Web 进程，使已加载的模块更新。

## 验证

```powershell
node --experimental-strip-types --test app/api/models/new-openai-models.test.mjs lib/openai-model-catalog.test.mjs lib/openai-model-refresh.test.mjs lib/models-cache.test.mjs lib/models-config-store.test.mjs lib/model-scope.test.mjs lib/rpc-manager.test.mjs
```

这些测试使用临时目录、虚构凭证和模拟模型请求，验证 Web 模型列表、新建/恢复/切换会话、协议与参数、配置覆盖、缓存、并发与超时。它们不发起真实模型推理，也不修改学生或历史会话数据。
