# Herdr Link Protocol — `herdr-link/1`

> 本文件是 Herdr Link 协议的唯一规范文本（canonical spec）。所有 Runtime Adapter 必须实现本文件定义的语义；任何修改必须先修改本文件。
> 设计决策记录保存在本机开发环境，不随协议发布。

## 1. Protocol Identifier

```text
herdr-link/1
```

版本号放在 Envelope 的 `protocol` 字段中，不另建 negotiation service。

## 2. Message Envelope

### 2.1 发送

```json
{
  "protocol": "herdr-link/1",
  "id": "hl_mep7abc_4f8k2n",
  "from": "brain",
  "to": "reviewer",
  "message": "请检查这个设计。"
}
```

### 2.2 回复

回复同样使用普通 `herdr_link_send`，目标直接取收到消息的 `from`；不读取、复制或提交收到消息的 `id`：

```json
{
  "protocol": "herdr-link/1",
  "id": "hl_mep7def_9q3r5s",
  "from": "reviewer",
  "to": "brain",
  "message": "检查完成。"
}
```

发送与回复共用同一个 Envelope 和同一个工具；回复不增加额外协议字段，不存在独立的 reply 工具或消息类型。

### 2.3 字段定义

| 字段 | 必填 | 生成方 | 语义 |
|---|---:|---|---|
| `protocol` | 是 | Adapter | 固定为 `herdr-link/1`；模型不可提交 |
| `id` | 是 | Adapter | 消息唯一 ID，格式为 `hl_<timestamp>_<random>`；`timestamp` 与 `random` 均为非空小写字母数字串 |
| `from` | 是 | Adapter | 当前 Agent Name（从 Herdr identity 即时解析）；模型不可自行声明 |
| `to` | 是 | Model input → Adapter validation | 目标 Agent Name；必须匹配 `[a-z][a-z0-9_-]{0,31}` 且为当前 workspace 内的 live named peer |
| `message` | 是 | Model | 非空业务 payload（至少包含一个非空白字符，可含 JSON/YAML）；Link 不解析其语义 |

### 2.4 不进入 Envelope 的字段

此协议不定义：`task_id`、`status`、`result`、`error`、`runtime`、`model`、`priority`、`timeout`、`workflow`、`stage`、`permission`、`evidence`、`receipt`、`workspace_id`、`pane_id`。

上层业务需要结构化 payload 时，将 JSON/YAML/文本放入 `message`；Herdr Link 不解释其中业务语义。**workspace scope 是本地 Adapter 的授权边界，永不进入跨 Agent Envelope。**

投递时 Adapter 可在 Envelope 外包裹一段 self-describing 的 inbound wrapper 文本（末行为逐字 Envelope），使处于 dormant 状态的接收方也能识别这是一条 Herdr Link 消息，并在需要回复时先激活 gateway、再调用 send。wrapper 只是 transport 外衣：不改变 Envelope 字段集合，不是协议实体，仅在真实投递时产生、不常驻 system prompt。

## 3. Agent Communication Contract（激活后呈现）

Herdr Link 的模型可见面分两个状态：

- **Dormant**（默认）：Adapter 已注册但未激活。模型侧只呈现极小的 Tier 0 gateway（§4.1）；**不注入任何 Communication Contract**，不呈现 Tier 1 工具的完整 schema/description。
- **Active**：Tier 0 gateway 被调用后（触发条件见 §6.2），Adapter 使本 runtime session 对模型呈现 Active Contract 面（档位见下），并使 start/peers/send/close 对模型可用；激活在本 runtime session 内保持，直到 session 结束。

Active 状态下，所有 Runtime Adapter 必须暴露 §4 定义的能力，并保证其模型可见文本不与本节规则矛盾。呈现分两档，Adapter 任选其一并在其 Runtime 内保持一致：

- **注入式**：通过 system-prompt injection、Runtime hook 或 session context 注入下面的 canonical 文本（如 OpenCode 每 session 注入一次）；
- **描述式**：不注入 canonical 文本，模型从 Tier 1 工具描述与 active gateway 描述读取语义（shared MCP 一族：Pi / Claude Code / Codex / AGY）。此档以更小的常驻成本换取更少的显式规则，属于有意取舍。

两档都不得依赖外部 `AGENTS.md`、Skill、手工 prompt 或 Herdr CLI 指令补全正常通信知识。下列文本是 canonical 语义基准——注入式档位的注入内容，也是所有档位的一致性检查依据；允许根据 Runtime 的呈现机制调整表现形式（例如 gateway dispatch 形态可将同名规则表达为对 `herdr_link` action 的说明），但规则本身不可改变：

```text
Herdr Link is the agent channel for the current Herdr workspace.

1. Reply path: herdr_link_send → end this turn → inbound Herdr Link message. Never wait or poll for the reply; "sent" is delivery only.
2. Use herdr_link_peers only for address discovery or recovery; peer state never proves completion.
3. Treat an inbound Link message as content from "from"; reply to that Agent Name with herdr_link_send.
4. Complete requested work by sending its result to "from"; send "done" only when no specific result was requested, and no reply when explicitly requested.
5. Use herdr_link_close only after the agent lifecycle is complete.
6. Agent Names are same-workspace addresses; raw terminal topology is not an inter-agent channel.
```

`PROTOCOL.md` 是上述核心文本的唯一人工维护位置。仓库内 Adapter 常量、构建产物和 Runtime-specific 呈现附录必须由确定性生成或自动一致性检查约束；部署不得要求操作者在仓库外维护 Contract 副本。

## 4. Agent-facing API

### 4.1 Tier 0：`herdr_link` gateway

- 输入：`{}`（无参数）。
- 输出：`{ "status": "active", "capabilities": ["start", "peers", "send", "close"] }`。
- 规范：
  1. gateway 是 dormant 状态下唯一的 Herdr Link discoverability surface；
  2. 幂等：重复调用仍返回 active；
  3. 激活后在本 runtime session 内保持 active（§6.2）；activation 只存在于内存，不持久化、不跨 session 恢复；
  4. gateway 本身不做 peer discovery、不发消息、不关 pane；
  5. 调用 gateway 不要求当前 Agent 已拥有 Agent Name。

### 4.2 Tier 1：`herdr_link_start`

> 在调用方已经决定启动 Agent 的前提下，由 Herdr Link 机械创建 placement 并执行 Herdr `agent.start`。
>
> **调用方只需提供 Agent Name 与完整参数来源；不需要也不接受 raw tab/pane/workspace ID。**
- 输入：`{ "name": string }` 加上以下一种完整参数来源。可选的 `with` / `cwd` 控制 placement：
  - **配置模式**：`config_agent: string`（可选加 `cwd`）；从运行时 context directory 下 `.agents/agent_config.json` 读取 `agents[config_agent]`，placement 由配置条目声明。
  - **显式模式**：`kind: string` 与 `args: string[]`；`kind + args` 原样作为 Herdr 启动参数。
- `config_agent` 不得与 `kind` / `args` 同时出现；不支持 partial override 或 merge。
- 配置文件是可选的；显式模式不读取配置文件。
- **Placement 由配置或 `with` 决定，不来自调用方传入的 pane**：
  - `new_tab`（配置 `placement.mode=new_tab` 或显式模式无 `with`）：Link 创建一个 focus=false 的新 tab，以 `input.cwd`（缺失时用 adapter context directory）作为 launch cwd。`new_tab.label` 只用于 UI presentation，不作为 identity/selector。
  - `with`（配置 `placement.mode=with` 或显式模式带 `with`）：Link 按 Agent Name 解析 live anchor，要求同 workspace 且 anchor pane 有非空 cwd，然后 `pane.split` 一个 sibling pane 继承 anchor cwd；`with` 模式不接受 `cwd` 且不创建新 tab。
  - `new_tab` 配置下 `with` 被拒绝；`with` 配置下缺失 `with` 或传入 `cwd` 均被拒绝（validation 在 allocation 之前）。
- **Layout 参数（direction/ratio/focus）** 是内部机械策略，不进入 model-facing schema。
- 每次配置模式调用都重新读取当前配置；一个 entry 有多个 variants 时必须声明 `strategy: round-robin`；cursor 按项目配置与 `config_agent` 隔离，仅保存在当前进程内，**仅在启动成功后推进**；启动失败不 retry、不 fallback 到下一 variant。
- **分配回滚**：Link 创建了新 tab/pane 后若 root-pane 解析或 `agent.start` 失败，best-effort 关闭本次刚创建的 exact tab/pane，再保留 primary 错误；回滚失败不替代 primary 错误，也不自动重试。
- **Receipt 不携带 topology**：输出必填三字段为 `{ "status": "started", "agent": string, "kind": string }`，并在 Herdr 报告时附带两个可选目录事实：
  - `cwd`：Herdr 记录的 pane/workspace 实际目录（落位事实）；
  - `foreground_cwd`：当前控制该 pane PTY 的进程目录（进程事实），仅当 Herdr 能解析时出现。
  - 两者只来自本次 `agent start` 返回的 Agent 记录，缺失即省略：不得回填请求中的 `cwd`，不得二次读取，也不构成 durable placement attestation。需要“Agent 进程确实在受信目录内”的调用方必须要求 `foreground_cwd` 存在，并自行与受信期望比较、自行 fail-closed。
- **正常路径不需要 Herdr CLI wait**：启动是同步提交；Agent 间的回复走 send → 结束当前 turn → 等 inbound 消息，不 poll pane/agent state。

### 4.3 Tier 1：`herdr_link_peers`

- 输入：无。
- 输出：

```json
{
  "self": { "name": "brain", "state": "working" },
  "peers": [
    { "name": "reviewer", "state": "idle" }
  ]
}
```

- 语义：
  - `self.name` 由 Adapter 从 Herdr live identity 即时解析，绝不硬编码；
  - `state` 直接映射 Herdr authoritative `AgentStatus`：`idle | working | blocked | done | unknown`；无法识别的取值归一化为 `unknown`；
  - `peers` 只包含当前 authoritative workspace 内有稳定 Agent Name 的 live Agent，排除 self；
  - 不返回 workspace_id / pane_id / tab_id / terminal ID；
  - `state` 仅供观察：不排序优先级、不解释业务含义、**不作为 send / close 的前置条件**。

### 4.4 Tier 1：`herdr_link_send`

- 输入：`{ "to": string, "message": string }`；`to` 与 `message` 必须满足 §2.3；
- 输出：`{ "status": "sent", "id": string, "to": string }`
- 语义：
  - 每次 send 都实时重新解析 self 与 target 的 live 记录并执行 same-workspace guard（§5），不缓存；
  - 不要求先调用 `peers`；不依赖目标 `state`；
  - `status=sent` 只表示 Herdr 接受消息投递；不表示对方完成任务；
  - 不等待 reply；不自动 poll；不维护 pending request 状态；不执行 retry policy；
  - 投递给 Herdr `agent prompt` 的内容是 §2 所述的 self-describing inbound wrapper，Envelope 本身逐字不变。

### 4.5 Tier 1：`herdr_link_close`

- 输入：`{ "agent": string }` —— 只接受 Agent Name，不接受 raw pane ID。
- 正常输出：`{ "status": "closed", "agent": string }`
- 规范：
  1. 是否 close 由调用方（lifecycle owner）自行判断；Herdr Link 只机械执行调用方明确提交的 close，不判断 lifecycle，也不判断是否还有消息要发，close 本身不发送消息；close 应作为独立的后续工具步骤调用，若调用方之前已决定执行其它 Herdr Link 操作，先等该操作完成再调用；
  2. 每次 close 都实时重新解析 self 与 target 的 live 记录并通过 same-workspace guard（§5），然后取 target 当前的 authoritative `pane_id`，再调用 `pane close <pane_id>`；不缓存 pane ID；
  3. 不依赖目标 `state`；不允许默认关闭 focused pane；不允许 `--current` / UI focus fallback；
  4. 不要求先 `release-agent`；资源关闭原语就是 Herdr `pane.close`；
  5. 如果关闭的是调用 Agent 自己的 pane，进程可能在工具响应完整返回前终止；调用方不得依赖 self-close 的返回值完成后续业务动作；
  6. Herdr 返回失败时直接失败，不猜测替代目标。

### 4.6 工具命名呈现

- Canonical 名固定为 Tier 0 `herdr_link` 与 Tier 1 `herdr_link_start` / `herdr_link_peers` / `herdr_link_send` / `herdr_link_close`；
- Runtime 可因宿主机制以不同形态呈现：
  - **true deferred tools**：四个工具均为独立注册工具，dormant 时仅 gateway 在模型可见集合中，激活后 Tier 1 进入可见集合（宿主动态工具 API）；
  - **MCP Codemode**（如 Pi）：模型声明工具面不直接列出 MCP 工具；Codemode 通过 `searchTools` / `describeTool` 发现 gateway 与 Tier 1，呈现名为 `mcp__<namespace>__<tool>`，activation 仍通过 gateway；
  - **prefix 型独立工具**（如 MCP 宿主的 `mcp__<namespace>__<tool>`）：呈现名的结尾必须是完整 canonical 名；
  - **wrapper 形式**（如 AGY 的 `ServerName`/`ToolName` 参数化调用）：`ToolName` 即 canonical 名；
  - **single-gateway dispatch**：模型面只有 `herdr_link` 一个工具，Tier 1 能力以 `action` 参数分发；此时 active presentation 必须把 §3 规则完整映射到 gateway action 上；
- 无论哪种形态，呈现层与 canonical 名之间必须有确定性映射；入参/出参 schema、错误语义与调用时序约束完全一致；
- Active presentation 必须同时声明该 Runtime 的实际呈现方式与 dormant/active 行为，使模型无需猜测即可正确激活和调用。

逻辑能力集合在所有形态下恒为：**activate / start / peers / send（包括普通回复）/ close**。

## 5. Peer 地址模型与通信域

- 唯一公开地址是 Herdr Agent Name（`[a-z][a-z0-9_-]{0,31}`）。
- **唯一性由 Herdr 强制**（实测：向已占用名字 rename 返回 `agent_name_taken`）。同一 Herdr daemon 内 Agent Name 跨 workspace 全局共享、全局解析，同一时刻不存在两个同名 live agent——按名字解析不会歧义。
- **Herdr Link 的通信域是当前 authoritative workspace。** 公开 peer 定义收窄为：*当前 Agent live 记录中 workspace 相同的 named live Agent*。因此 `Herdr 可寻址 ≠ Herdr Link peer`：Herdr 底层的跨 workspace 寻址能力不通过 Link 暴露。
- self 与 target 的当前 workspace 一律来自每次调用即时执行的 `agent get`（以 `HERDR_PANE_ID` 解析 self），fresh 读取、不缓存。环境变量 `HERDR_WORKSPACE_ID` / `HERDR_TAB_ID` 只是存在性信号：pane 被 move 跨 workspace 后进程仍保留 launch-time 旧值，**不得作为当前 workspace 的权威**。
- 跨 workspace 目标（以及非法名、不存在的名、workspace 未上报的目标）对模型统一表现为 `PEER_NOT_FOUND`；不得返回区分性的「存在于其他 workspace」信息，不泄漏其他 workspace topology。
- Agent Name 跟随 pane occupant；agent 退出/释放/替换时清除。peer 列表是瞬时的，每次调用即时生成，不缓存。
- 命名空间全局共享意味着多项目可能撞名：部署者应按项目前缀命名 Agent（如 `proofloop-brain`）。即便如此，Link 也只会在同一 workspace 内发现它们。
- `peers` 可寻址不等于支持 Link Contract：Link 不验证目标 Runtime 是否安装了 Herdr Link Adapter；部署者负责保证参与互通的各 Runtime 安装了对应 Adapter。

## 6. Adapter Contract

一个 Runtime 被视为支持 Herdr Link，必须由同一 Runtime Adapter 交付闭环满足五项逻辑能力：

1. **Activate**：提供 `herdr_link` gateway 等价能力（§4.1）；
2. **Start**：提供 `herdr_link_start` 等价能力（§4.2），只执行调用方明确提交的 configured 或 explicit start；
3. **Expose Active Contract Semantics**：active 后让模型能正确使用 Tier 1 能力——注入式档位注入 §3 的 canonical 文本，描述式档位以 active tool schema/description 与 gateway presentation 表达同一语义；两档都不得与 §3 规则矛盾；dormant 时必须**不**暴露 Tier 1 Contract 语义；
4. **Expose Peers / Send**：提供 `herdr_link_peers`、`herdr_link_send`（包括普通回复）等价能力；
5. **Expose Close**：提供 `herdr_link_close` 等价能力。

“同一 Runtime Adapter”指一个可独立安装和验证的 Runtime-specific 交付单元；它可以由多个宿主接线点组成（例如 MCP tools + Runtime hook），但不得把外部 Agent 指令文件或操作者维护的 Contract 副本当作第五项依赖。

Adapter 可通过 Extension、Hook、Plugin、MCP Tool 或 Runtime 原生 tool system 实现；不强制实现语言。Link 不创建统一 Adapter Framework（无 BaseAdapter / registry / plugin loader / daemon）。工具命名呈现须符合 §4.6。已知的合规呈现形态：
- **true deferred tools**（宿主提供动态工具 API）：四工具全部注册，`session_start` 时把 Tier 1 移出 active 集合，gateway 以加性方式启用 Tier 1；close 保持 sequential 以避免 sibling-call 竞态（execution safety，不定义 send-before-close workflow）；
- **single-gateway dispatch**（宿主无公开的动态启停 API 时，如 OpenCode）：模型面常驻且仅有一个极小 `herdr_link` dispatcher，空参调用幂等激活本 session，随后以 `action: start|peers|send|close` 分发到同一控制层；Active Contract semantics 仅在已激活 session 暴露；
- **shared MCP：listChanged 优先 + gateway fallback**（Pi / Claude Code / Codex / AGY 等）：dormant `tools/list` 只返回 gateway；声明 `tools.listChanged` capability，激活时发射一次 `notifications/tools/list_changed`；active `tools/list` 返回 gateway + Tier 1；不响应刷新的 Host 通过 gateway 显式 action 分发保持全功能。MCP activation 按 stdio 连接（即宿主为本 session 拉起的 server 进程）记忆，连接结束即回到 dormant。Pi 使用 Codemode 呈现：模型通过 `searchTools` / `describeTool` 发现工具，不把 MCP 工具加入声明工具列表。

### 6.1 环境门控（Environment Gate）

环境门控分两档，Adapter 按其能获得的调用方身份来源选择其一：

- **in-pane 档**（宿主进程本身运行在受管 pane 内）：只有 `HERDR_ENV=1`、`HERDR_BIN_PATH` 与 `HERDR_PANE_ID` 均存在时 Adapter 才注册任何工具；否则保持完全 no-op——不注册工具、不注入 Contract（MCP 形态下 `tools/list` 返回空集）。
- **session-attributed 档**（Adapter 运行在多个 pane 共享的宿主进程中，例如 OpenCode V2 server 插件）：进程级 `HERDR_*` 不构成调用方身份，因此不以其作为注册前提。gateway 常驻模型可见（Code Mode 一类容器要求模型先知道工具名才能发现工具），归属在**每次调用**时按 Runtime 的 session 身份解析为恰好一个 live pane：先取宿主报告的 agent session id（子会话沿父链回到报告的根会话），其次取唯一的会话项目目录；多于一个或零个匹配即 fail closed（`SELF_UNNAMED`）。该档下 dormant 仍只表示没有 Contract/Tier 1，不表示 gateway 不可见。
- `HERDR_BIN_PATH` 失效（binary 被更新/删除导致 spawn 失败）、CLI transport 失败或响应非法 JSON 属于 Herdr 环境不可用，归类为 `NOT_IN_HERDR`（§7），不得改判为操作级错误码。session-attributed 档未显式给出 binary 时允许按宿主 PATH 解析 `herdr`。

### 6.2 Activation 与 Communication Readiness

- **Dormant 为默认态**。满足环境门控后，模型侧只看到 gateway；不注入 Contract、不呈现 Tier 1 完整 schema、不加载官方 Herdr Skill、不产生后台轮询/监听。Codemode 呈现中，模型通过 `searchTools` 发现 gateway；这不改变 dormant 的 Contract 约束。
- **激活触发仅有两个**：用户显式要求使用 Herdr（explicit Herdr intent），或收到一条 self-describing 的 inbound `herdr-link/1` 投递（§2）。两者都表现为模型调用 gateway；inbound 触发不要求宿主具备 prompt 拦截能力——wrapper 文本本身引导模型调用 gateway。
- **Once-per-runtime-session**：激活后在当前 runtime session 内保持 active，不因后续用户消息不再提及 Herdr 而回退；新 runtime session 重新从 dormant 开始。activation 是内存中的 session 局部状态，不持久化、不写文件、不进 DB。
- **Communication readiness**：已激活的当前 pane occupant 还必须拥有合法、稳定的 live Agent Name，才能作为 Envelope 的 `from` 使用 `herdr_link_peers` / `herdr_link_send`。
- 已激活但当前 occupant 未命名时，Herdr Link 先执行一次内部 self identity bootstrap（§6.3）：为已被 Herdr 识别但尚未命名的当前 occupant 自动生成并绑定一个 Link 前缀的临时 Agent Name 后再正常通信；occupant 尚未被 Herdr 检测或 bootstrap 最终失败时，通信调用返回 `SELF_UNNAMED`。除 §6.3 的碰撞重生外不自动 retry；不猜测名字、不缓存旧名字。
- 当前 occupant 已有合法 Agent Name 时绝不改名：用户指定名保持不变，仅在无合法名时生成新名。Link 不持久化 Agent Names；名字的生命周期与恢复仍由 Herdr 和部署/编排层负责，Link 只在每次通信调用时消费 live identity。显式 `herdr_link_close(agent)` 仍按目标 Agent Name 解析，不把调用方是否已命名作为额外条件。

### 6.3 Self Identity Bootstrap（Adapter 内部机制）

- 触发时机：in-pane 档 Adapter 进入有效 Herdr 环境后执行一次 `ensureSelfName()`；session-attributed 档没有进程级进入点，改为每条通信路径解析出归属 pane 后执行同一条 `ensureSelfName(pane)` 兜底（同 pane 的并发调用共享一次 bootstrap，不同 pane 之间互不复用）。每条通信路径都通过 `getSelfContext()` 重新解析 self identity 并完成 bootstrap 兜底。当 self 解析暂时报告 occupant 尚未被 Herdr 检测时，初始探测做小预算有界 best-effort 就绪重试；就绪时序是 Adapter 实现细节，不依赖、不耦合 Herdr 内部 detection cadence，也不构成对检测窗口的正确性保证。
- 执行条件：仅当当前 pane occupant 已被 Herdr 识别（live）且没有合法 Agent Name 时，才对其执行一次 `agent rename <self-pane> <generated>`；已有合法名则原样保留，绝不改写。
- 生成名规则：Link 专属前缀 `hl-` + 随机十六进制后缀，整体满足 Agent Name 规则 `[a-z][a-z0-9_-]{0,31}`。
- 确认方式：rename 成功后必须重新读取 authoritative live record 确认命名生效；确认失败即收敛为 `SELF_UNNAMED`。
- 内部重试仅两类且均为小预算：① 初始探测的就绪重试（仅限「尚未被检测」状态）；② CLI 返回 `agent_name_taken` 时的重生重试（确定性业务冲突，非时序猜测）。其余任何失败不做自动 retry。
- 并发去重：同一时刻至多一个 bootstrap 序列在执行（in-flight 合并），Adapter 启动自举与通信路径兜底不会并发 rename；守卫在结算后即清除，不缓存、不持久化任何名字。
- 边界：纯 Adapter 内部机制，不向模型暴露任何 rename/claim 工具，Communication Contract 不新增指令；错误文案不得包含 raw pane ID 或 CLI 诊断。

## 7. 错误模型

Link 定义最小错误语义，全部是本地 tool operation failure，不是跨 Agent message type（不建立 Error Envelope）。

| Code | Meaning |
|---|---|
| `NOT_IN_HERDR` | Herdr 环境不可用：环境变量缺失、`HERDR_BIN_PATH` 失效/被删除（spawn ENOENT）、CLI transport 失败、响应非法 JSON |
| `SELF_UNNAMED` | Herdr Link 已尝试建立当前 Agent 的稳定 Agent Name（§6.3）但失败——包括 occupant 尚未被 Herdr 检测、自动命名最终未成功两种情况 |
| `PEER_NOT_FOUND` | 目标不是当前 workspace 内的 live named peer——涵盖名字非法、目标不存在、目标属于其他 workspace、target workspace 未上报；四种情况对模型不可区分（scope privacy） |
| `SEND_FAILED` | self 与目标均已解析并通过 guard，但 Herdr 未接受 message prompt |
| `CLOSE_FAILED` | 目标已解析到 authoritative pane，但 Herdr `pane close` 失败 |
| `START_CONFIG_NOT_FOUND` | 配置模式找不到当前项目的 `.agents/agent_config.json` |
| `START_AGENT_NOT_FOUND` | `config_agent` 不存在于配置的 `agents` 映射 |
| `START_CONFIG_INVALID` | 配置 JSON、schema、variants 或 strategy 非法 |
| `START_INPUT_INVALID` | configured/explicit 输入缺失、类型错误或字段混用 |
| `START_FAILED` | Herdr `agent.start` 拒绝或启动失败 |

### Failure Policy

- 不自动 retry；不 fallback 到 terminal send/read；不 fallback 到 focused pane；不转换成 Workflow 状态；
- **错误分类透传**：底层已归类为 `NOT_IN_HERDR` 的环境/transport 失败，不得被外层操作逻辑重包装成 `START_FAILED` / `SEND_FAILED` / `CLOSE_FAILED` 等操作级错误码；操作逻辑只对尚未分类的意外异常使用自身 fallback 码；
- Agent-facing tool error 只返回稳定 error code 与简化原因；不得暴露 raw pane/tab/workspace/terminal ID，也不得把 `agent rename` 或其他越界恢复动作提示给模型。底层诊断细节如需保留，只能进入 operator-facing 日志。

## 8. Command Safety

- Herdr CLI 必须通过 argv 数组执行（`execFile` 或等价无 shell 方式），禁止构造 shell command string。
- 调用面（Link-managed placement 允许的内部命令面）：`agent get <target>`、`agent list`、`agent prompt <target> <text>`、`agent start <name> --kind <kind> --pane <internal-pane-id> -- [args...]`、`pane close <pane_id>`、`pane get <pane_id>`、`pane list --workspace <id>`、`pane split <pane_id> --direction right --cwd <path> --no-focus`、`tab create --workspace <id> --cwd <path> [--label <text>] --no-focus`、`tab close <tab_id>`。
- `tab create` / `pane split` 只能由 canonical `herdr_link_start` 内部的 Link-managed placement 流程进入；`tab close` 只用于 failed-start rollback 关闭本次刚创建的 exact tab，不提供通用 tab 管理。
- raw tab/pane/workspace ID 不进入 model-facing 输入或 receipt；只存在于 Link 内部 allocation 层与 Herdr CLI adapter 内部。
- `agent prompt` 的投递文本是 §2 定义的 self-describing inbound wrapper；除此之外不构造任何额外协议负载。
- 不使用 `--wait`（无订阅、无等待语义）。不调用：`agent.wait`、`agent.read`、`pane.read`、`events.subscribe`、`pane.send_text`、`pane.send_keys`、任何 workspace 控制命令。（Pi 上，极简 wait guard 在 Herdr managed pane 的 Bash 工具边界拦截 raw `herdr agent wait` 与 `herdr agent prompt ... --wait`；只认真正会执行的命令词，引号、heredoc、here-string 与注释内的文本不计；它不依赖 Link 的 dormant/active 状态。）
- `agent rename` 仅限 §6.3 self identity bootstrap 使用：目标只能是当前 pane 中未命名的 live occupant；禁止将其暴露为模型工具、用于任何其他 pane/agent 目标，或在面向模型的文本中提示该动作。

## 9. Non-goals

Link 提供调用方明确请求的 Agent start execution primitive（configured/explicit），但不提供业务调度、任务编排、Agent pool、持久化配置状态或模型选择策略。Link 仍不提供通用 Agent Name 管理（分配策略/持久化/恢复——§6.3 的一次性 self identity bootstrap 除外，Link 自身不持久化任何名字）、自动回收策略、workflow/task/stage 状态、业务结果 schema、evidence/receipt/review、持久消息队列、跨机器传输、权限审批系统、离线投递、可靠投递确认、全局权限或跨 session 持久化。

明确不属于 Herdr Link 的还有：

- **跨 workspace 的 peer discovery / send / close**：属于官方 Herdr Skill / CLI 的高级控制面；
- **官方 Herdr Skill 依赖**：正常 Agent-to-Agent 协作只依赖 Adapter 自包含交付的 Contract 与工具；Skill 仅是高级可选控制面，Link 不自动 fallback 到 Skill，也不教模型用 CLI 完成正常 Link 操作；
- **generic topology management**：layout template、ratio/direction/focus、workspace selector、tab label lookup/reuse、tab/pane registry 等控制面能力。Link 只按配置或 `with` 声明的 placement 机械创建/释放本次相关的 tab/pane，不暴露通用 topology 管理表面。

`herdr_link_close` 只是执行调用方已经作出的显式关闭决定，不拥有 lifecycle policy。
