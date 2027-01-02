# 隧帆 · TunnelSail

Windows / macOS 独立托盘工具，使用本人获授权的模型 API，不依赖 CC Switch，不共享任何 ChatGPT 登录凭据或订阅额度。

## 需求与验收
- 连接专用 SSH 低权限账号；每台设备独立 Ed25519 密钥。私钥留在设备，用户复制公钥给管理员。服务器主机指纹由管理员通过可信渠道确认；未知/变更指纹不自动接受。
- 仅从 127.0.0.1 的指定端口转发到服务器指定的环回 API 端口。默认示例 10769；端口冲突拒绝。无系统代理、DNS、网卡、防火墙、路由、VPN 或其他进程修改。服务器地址、账号按实际授权配置，绝不保存管理员密码。
- 首次配置模型 API Key；仅用 OS 加密存储。API 健康检查通过才切换 Codex；要求 Responses API 兼容，普通 Chat Completions 接口不等同于可用。
- 使用官方自定义 provider 的 auth.command，不复制或覆盖 Codex 的 auth.json，也不读取 ChatGPT 登录令牌。切换仅修改 config.toml 的 model_provider 及独立 provider 定义，模型不受工具控制；正常断开原字节恢复。异常退出后，下次启动恢复；并发编辑时保留无关字段和注释，仅恢复本工具管理的字段；若管理字段已被其他程序修改则停止而非覆盖。现有会话可能仍使用原配置，不自动重启 Codex。
- 托盘显示未连接、连接中、已连接、重连中、错误。关闭窗口最小化到托盘；右键连接、断开、恢复/退出；意外断线先恢复 Codex 配置，再带上限间隔的持续退避重连（认证或主机指纹异常时停止，不重试）；显式断开会取消重试。
- SSH 守护子进程监听父进程 IPC；父进程崩溃、退出或关机后不会继续转发。只关闭本程序创建的进程。默认不自启、不在启动时自动连接。
- Windows 在 AMD 隔离验证；macOS 配置与打包脚本可共用，实际 DMG 构建及签名/公证、托盘行为需要 Mac 进一步实测。不对 iOS 作本版承诺。

## 本地开发
Node.js 22+、Git、系统 OpenSSH 客户端。运行 npm ci、npm test、npm start。Windows 安装包 npm run dist；在 macOS 本机 npm run dist:mac。
不把设备配置、私钥、API Key、真实服务器信息或个人学习项目放进仓库。安装包仅提供程序，不预置通用私钥与管理员凭据。

## 首次使用
1. 填写 SSH 主机、端口、专用用户、服务器端口及本地端口、管理员给出的 Ed25519 SHA256 主机指纹。
2. 点击生成设备密钥、复制公钥，将公钥交给管理员登记。服务器侧使用独立非管理员账号，只允许指定目的地址的本地端口转发，禁用交互 shell、TTY、代理/远程转发；管理员必须保留自己的登录方式。
3. 填写独立 API Key，模型在 Codex 内选择。使用已获授权的 API，且中转服务需提供标准 Responses API。
4. 点击连接；先核验指纹、SSH 转发、模型列表，再启用 Codex provider；新开的 Codex 会话读取新配置。断开恢复，退出完全停止本工具。
5. 若其他工具修改了无关配置，恢复时会保留这些修改；若供应商或本工具的供应商配置本身遭修改，工具会报冲突，保留现有文件及加密恢复日志，避免覆盖。

参考官方 Codex 配置：https://developers.openai.com/zh-Hans/docs/config-file/config-reference

## 2027-01-01 AMD 验收记录
- 20/20 自动化测试通过：独立端口、公钥/指纹、真实 OpenSSH 回环连接、模型列表认证、配置事务与冲突保护、持续重连、关闭恢复、父进程断开后的 SSH 释放。
- 隐藏 Electron 界面真实点按连接/断开，使用本机临时 SSH 服务和虚构 API Key；实际 Codex CLI 0.180.0-alpha.5.1 通过 Responses API 向模拟接口发送测试请求并收到 MOCK_OK。未调用真实模型、未访问真实 KVM、未读取原 Codex 登录凭据。
- 独立程序的凭据助手输出经过授权的测试 Key；Windows 使用当前用户 DPAPI（API Key 和恢复日志），原配置逐字节恢复。程序被强制结束后，转发端口释放，再次启动从持久化恢复日志恢复原配置。没有执行整机重启。
- Windows 真实生产连通尚待：管理员创建只允许转发 127.0.0.1:10769 的专用非管理员 SSH 账号，登记每台设备公钥并提供可信主机指纹、实际授权的中转站 API Key 和兼容模型 ID。不要把 root 密码导入程序。需确认实际 API 兼容 Responses，不自动重启现有 Codex。
- macOS 代码/打包脚本已按跨平台设计，尚无 Mac 实机测试；需在 Mac 生成 DMG，验证 Keychain、OpenSSH、菜单栏行为、恢复流程与 Apple Silicon/Intel 对应构建。
- 无自启、无远程公开配置、无系统级网络更改、无上传学习/会话数据。所有临时进程完成后退出。签名/公证尚未配置，Windows 交付为本地开发预览。

- 最终打包的 Windows x64 EXE 实测：隐藏界面→真实回环 SSH→真实 Codex CLI 模拟 Responses→断开恢复成功；强制结束打包应用后 SSH 端口释放，重开恢复原文件。并发无关配置/注释保留，管理字段冲突不覆盖。
- 本地 NSIS 安装包：dist/api-tunnel-switch-0.1.0-x64-setup.exe；SHA256 7047854FDC419850DDFAD7EE3DEDE63F46265AE4523E04B88218873AAF080213；未签名。
- 界面截图为模拟连接，不是实网连接：[preview.png](docs/preview.png)。

## v0.1.1 诊断和环境检查
- 窗口底部与托盘菜单支持手动导出 JSON 诊断。只记录固定状态/错误码、系统和软件版本、最近200条事件与恢复结果；不采集服务器地址、账号、端口、模型名、API Key、SSH 公私钥、凭据、配置内容、文件路径或自由文本日志，不自动上传。
- 环境检查识别系统 SSH 工具和 Codex CLI；打包版本自带 Electron 运行环境。缺少组件时提供官方安装指引，用户自行确认安装后重新检查；不暗中提升权限、不自动执行远程安装脚本。
- 源码测试需要 Node.js 22；安装包用户无需额外安装 Node.js。Mac 需 macOS 13 Ventura 或更新系统（Electron 44+ 不再支持 macOS 12），并选择 Apple Silicon 或 Intel 对应 DMG；GitHub Actions 使用官方标准 Mac runner，分别测试与构建。Mac 预览使用 ad-hoc 签名，未经过 Developer ID 公证，务必核对项目来源及 SHA256，按 macOS 正常信任流程处理，不关闭系统安全措施。
- 26 项自动化测试在 AMD 通过。Windows 与 Mac 发布以 CI 的每平台结果为准，真实 KVM 仍需已授权的 API 和受限设备 SSH 账号。

- AMD 源码隐藏界面实际点按导出诊断，报告通过密钥、主机指纹、账号、模型名及地址的泄露检查；真实 Codex CLI 模拟 Responses 请求及正常恢复亦通过。

## v0.1.2 packaging fix
Explicitly disable electron-builder auto-publishing during build jobs. Only the dedicated verified-release job can publish, using the repository-scoped Actions token. The initial v0.1.1 tag is preserved; its three platform test steps passed but packaging failed because implicit publishing expected a personal token.

## v0.1.3 速度与 SubLane 本人用量（预览）
- 连接后可测 SSH 建连时间和 API /models 往返时间；不调用模型生成，不消耗生成 Token。
- 可选 SubLane 普通成员登录，仅通过本地隧道读取本人的 API Key 元数据和对应 Key 的用量（今日、7 天、30 天）。管理员与普通成员均通过本人接口核对当前 Key；服务端无法证明 Key 隔离时不显示整账号统计。按服务端自然日与时区统计，UTC 今日在北京时间 08:00 切日；最多保留 90 天，价格不是账单。
- 托盘和主界面显示输入、输出、缓存 Token、参考费用、更新时间。价格来自公开 /api/pricing；未知定价/未报告 Token/覆盖不足明确标记，不能替代账单。
- 登录使用独立内存浏览器会话，不保存密码、不导出 Cookie、API Key 或请求正文。断开后清除会话及统计。真实 SubLane 部署版本仍需授权联调。
- 修复 Mac 两种架构的 DMG 资产命名，避免发布时重名。

## v0.1.4 开发预览：管理员发放与免安装使用

- 首次使用：点击“选择连接包”，输入管理员通过独立渠道交付的配对密码，确认服务器信息后导入。包中包含独立设备 SSH 密钥、参数和选填 API Key；使用 AES-256-GCM 和 scrypt 加密，不要将包与配对密码放在同一渠道，不要把任何真实包纳入 Git。导入已配置的设备会拒绝，避免覆盖原有联调配置。
- 管理员：高级设置输入一次可信服务器参数，然后“保存服务器模板”；首次准备服务器可生成一段需要管理员阅读、确认、在现有可信终端执行的初始化脚本。新账号才会新增限权 SSH Match 配置；已有账号仅检查，失败停止。脚本保留原配置备份，测试配置后才 reload，失败回滚；仅支持经过验证的 Linux OpenSSH/systemd/PAM 环境。请保持原管理员 SSH 会话打开，不在生产环境盲跑，务必核查实际来源 IP 下的 Match 规则。脚本最后显示主机指纹，不信任未经核实的网络扫描结果。
- 后续发放：输入设备名称和独立 API Key（可空），生成单独加密连接包。复制登记脚本，在授权管理终端执行，通过后将连接包与配对密码分渠道交付。每台设备单独发放、可撤销；发放历史保留公钥登记与撤销脚本，不保存私钥、API Key、配对密码。撤销时由管理员确认执行；已建立旧会话可能需在服务器端另行终止，不自动断开其他会话。
- 使用者：连接后只检查 API 认证和模型列表响应是否可达，不自动选择或强制设置模型；新 Codex 会话中选择模型。实际模型可用性及 Responses 协议取决于 Codex 客户端与中转站。
- 菜单统一中文。Windows portable EXE / macOS ZIP 不要求安装 Node.js；运行时仍需系统 SSH 和 Codex。正常退出恢复原 Codex 配置。未签名/未公证平台提示依操作系统规则处理。

## v0.1.5 使用体验修复
- 客户端不显示或要求模型 ID；旧配置包中的模型设置忽略。只管理供应商，不写入 Codex 的 model 字段；用户在 Codex 中的模型更改不再阻止断开恢复。旧版恢复日志继续兼容。
- 在线更换 API Key：先使用当前 SSH 隧道验证新 Key，验证失败保留旧 Key；验证成功原子保存并更新健康检查和后续凭据助手，不重新建立 SSH。新 Codex 会话使用新 Key。本人用量清空旧 Key 缓存并刷新当前 Key，仍保持按个人、按 Key 隔离。
- 所有界面操作有固定可见的进度、成功、错误或取消反馈。区分登录窗口开启、已登录、已登录但统计失败；允许管理员本人访问官方个人接口，禁止使用管理员总量代替个人用量。

## v0.1.7 品牌更新
- 名称更新为隧帆 · TunnelSail，保留内部应用标识、旧连接包、配置与密钥目录。

## v0.1.6 独立管理端与使用端
- 两个程序，共用同一 Git 项目与安全核心。TunnelSail Client 导入连接包、连接/断开、在线更换 Key、测速和本人用量，不含管理端菜单或管理 IPC；TunnelSail Admin 只配置模板、发放、复制登记/撤销脚本，不启动 SSH 隧道或操作 Codex。
- 使用端沿用 api-tunnel-switch 应用数据目录和原 appId；更换名称不会更换用户的 Key、SSH 密钥或恢复日志。管理员端独立数据目录，仅从旧目录读取并复制管理员模板及公开登记/撤销记录，不读取客户端凭据。旧版须先安全退出。
- Windows 各提供独立 portable EXE；macOS 分别提供 DMG 和 APP ZIP；预览包仍需真实授权服务器和物理 Mac 验收。
