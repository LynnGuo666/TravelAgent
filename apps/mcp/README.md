# 旅笺 MCP

本服务把旅行任务 API 暴露为标准 MCP stdio 工具。它适合向一个受信用户提供完整的旅行规划能力。底层供应商工具由 `@travel/providers` 管理。

## 运行

1. 启动 TravelAgent API 和后台 worker。
2. 准备服务密钥 `TRAVEL_API_KEY`，并在宿主进程设置固定的 `TRAVEL_USER_ID`。如未设置 `TRAVEL_API_URL` 则连接 `http://127.0.0.1:4180`。
3. 在仓库根目录用 `pnpm --silent --filter @travel/mcp start` 启动。标准输出仅用于 MCP 消息。
4. Hermes 可参考 [专属配置](./hermes.example.yaml) 和 [官方 MCP 文档](https://hermesagent.com/docs/user-guide/features/mcp)，把示例中的仓库路径和用户 ID 换成实际值。密钥只存于受信宿主环境。

一个进程使用固定身份，工具参数无法修改用户。给不同用户启动独立进程与配置；多人共享网关请改用验证来信身份的机器人或服务端 SDK。行程链接内有私密令牌，避免把它放入群聊、共享记录或日志。

## 调用

| 工具 | 使用方式 |
| --- | --- |
| `travel_create_task` | 传 `message` 自然语言需求，可选 `preferences` 与请求级 `idempotencyKey`。返回 `id`、`tripId` 和 `url`。 |
| `travel_get_task` | 传 `taskId`，可用 `waitSeconds` 短等任务完成，单次上限 30 秒。 |
| `travel_list_trips`、`travel_get_trip` | 列出当前身份的行程摘要，按 `tripId` 读取页面和当前版本。 |
| `travel_revise_trip` | 传 `tripId`、当前 `revision`、`message` 和可选 `idempotencyKey`。修改成功后仍使用同一个页面链接。 |
| `travel_cancel_task` | 用户要求停止时传 `taskId`，不删除历史页面。 |
| `travel_list_versions`、`travel_get_version` | 按 `tripId` 查询历史，指定 `revision` 预览。 |
| `travel_restore_version` | 传 `tripId`、当前 `revision` 和 `targetRevision`，恢复时生成新版本。 |

任务处于 `needs_input` 时把 `reply` 转给本人，收到补充后调用 `travel_revise_trip`。创建或追问超时时仅复用相同请求体和幂等键进行重试。409 表示版本冲突或有进行中的任务，应先查询当前行程。

将用户的原话传给 `travel_create_task`，无需选择出行模式，也不用给消息加前缀。例如 `{"message":"下周二杭州到上海当天往返，去程十点前到站，回程晚上六点后出发，有哪些直达二等座？"}`。收到结果后，用 `travel_revise_trip` 在同一页提出「保留去程，返程改到晚上八点后」，或继续安排住宿和游玩。调用方如只需要供应商数据，可直接使用[查询 MCP](../../packages/providers/README.md)。
