# gpt-image-skill

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](./LICENSE)

零依赖、跨平台（Windows / macOS / Linux）的 **GPT Image 2.6 / 2.5 Agent Skill + CLI**，原生兼容所有支持 `~/.agents/skills/` 规范的 AI Agent 客户端：
- **DeepSeek Harness（DSH Desktop / CLI / 远端执行节点）**
- **Codex（CLI / Desktop）**
- **Claude Code** 及其他支持标准 Agent Skills 的客户端

## 特点
- **零外部依赖**：仅需 Node.js 20+（无需 `npm install`、无需 Python、无需编译 `sharp`）。
- **彻底告别 MCP 参数校验坑**：不再出现空 `mask`/`markup` 互斥或静态图自带 GIF 参数报错。
- **完整三段能力**：
  - `generate`：文生图（默认 `gpt-image-2.6-flare`，复杂图/排版/文字用 `gpt-image-2.6-sunburst`）
  - `edit`：图生图 / 灰模上色 / 多图参考（最多 16 张） / `--mask` / `--markup`
  - `refine`：**多轮重复编辑**（自动维护 `v1.png → v2.png → v3.png` 与 `session.json`，支持 `--last` 接着改或 `--from v1` 回退分支）
- **配置与密钥分离**：仓库与 Skill 本身不含任何写死密钥或个人路径，开箱即用、方便团队分发。

---

## 快速安装

先克隆仓库并进入目录：

```bash
git clone https://github.com/QR-0W/gpt-image-skill.git
cd gpt-image-skill
```

### 方式 A：一步安装并写入网关地址与 Key（推荐）

macOS / Linux：
```bash
node install.mjs \
  --base-url https://api.example.com/v1 \
  --api-key sk-your-api-key
```

Windows（PowerShell 一行写法）：
```powershell
node install.mjs --base-url https://api.example.com/v1 --api-key sk-your-api-key
```

*(把 `https://api.example.com/v1` 和 `sk-your-api-key` 替换为你的 OpenAI 兼容网关地址与 Key；后续更换域名时只需再跑一次 `config --base-url` 即可，不影响已有 Key。)*

### 方式 B：只安装 Skill，用环境变量提供密钥
```bash
node install.mjs
```
然后设置系统环境变量 `OPENAI_BASE_URL`（或 `IMAGEGEN_BASE_URL`）与 `OPENAI_API_KEY`（或 `IMAGEGEN_API_KEY`）。

安装器会自动把 Skill 复制到 `~/.agents/skills/gpt-image`（DSH、Codex 等客户端都会自动识别），并自动跑一遍 `doctor` 检查网关连通性与可用模型。完成后**重启 DSH 或新开 Codex 会话**即可使用。

---

## 日常使用方式

安装完成后，直接在 DSH / Codex 等客户端对话里用自然语言提出需求即可，模型会自动按 `SKILL.md` 调用脚本并看图自检、多轮修改，例如：
- 「帮我画一张对比 Method A 和 Method B 的科研架构图，用 sunburst 高清」
- 「把这张灰模图渲染成上色完成的二次元手办实拍图，保留原姿势和画框」
- 「把刚才那张图的背景换成暖光暗调展示柜，主体颜色和姿势保持不变」

### 常用维护命令
```bash
# 自检配置与网关连通性
node ~/.agents/skills/gpt-image/scripts/imagegen.mjs doctor

# 查看网关支持的图片模型
node ~/.agents/skills/gpt-image/scripts/imagegen.mjs models

# 后续切换网关地址或输出目录（不影响已有 Key）
node ~/.agents/skills/gpt-image/scripts/imagegen.mjs config --base-url https://api.example.com/v1 --out-dir ~/generated-images

# 查看最近生成/多轮迭代记录
node ~/.agents/skills/gpt-image/scripts/imagegen.mjs history
```

## 运行单元测试
```bash
node --test test/imagegen.test.mjs
```

## License

This project is licensed under the **MIT + No Capture License (`MITNC-1.1`)** (`SPDX-License-Identifier: LicenseRef-MITNC-1.1`) — see [LICENSE](./LICENSE) for details.
