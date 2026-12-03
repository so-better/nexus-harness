# 发布流程（RELEASE）

本文件说明 Nexus 桌面应用的打包与发布步骤。**严格遵守顺序**：先改版本号 → 更新 CHANGELOG → 打包 → 上传产物 → 更新宣传站下载版本号 → 发布前端页面 → 提交推送。

- 打包产物输出目录：`apps/desktop/release/`（`electron-builder` 的 `directories.output`）。
- 本地暂存目录：仓库根目录 `archive/release/`（**已 git 忽略，不入库**；发布服务从这里读取产物上传服务器）。
- 发布服务：由独立的 Node 服务把 `archive/release/` 的产物上传到 `https://www.so-better.cn/nexus-harness/release/`，并把 `archive/website/` 发布到 `https://www.so-better.cn/nexus-harness/`。服务实现前，对应步骤手动上传。
- 应用名 / 版本来源：`apps/desktop/package.json` 的 `productName`（`Nexus`）与 `version`；产物命名为
  `Nexus-<version>-<os>-<arch>.<ext>`。

前置检查（建议在每次发布前执行）：

```bash
pnpm install          # 首次或依赖变化时；postinstall 会为 Electron 重建 node-pty
pnpm typecheck
pnpm lint
pnpm test
```

---

## 一、macOS 发布（在 macOS 机器上执行）

### 第 1 步：修改版本号

打包版本以 `apps/desktop/package.json` 的 `version` 为准；根目录 `package.json` 需同步为一致值。用 `npm pkg` 一次改两处，避免手改漏：

```bash
VERSION=0.0.2
npm pkg set version="$VERSION"
npm pkg set version="$VERSION" --prefix apps/desktop
```

（把 `0.0.2` 换成实际版本。）版本遵循 SemVer：`MAJOR.MINOR.PATCH`。核对两处一致：

```bash
node -e "console.log('root', require('./package.json').version, 'desktop', require('./apps/desktop/package.json').version)"
```

### 第 2 步：更新 CHANGELOG（两个文件）

把 `[Unreleased]` 下的条目归档到新版本小节，中英各一份，内容对应：

- `CHANGELOG.md`（英文）
- `CHANGELOG.zh-CN.md`（中文）

```markdown
## [0.0.2] - 2026-01-20

### Added

- ...

### Fixed

- ...
```

新版本号必须与第 1 步一致。

### 第 3 步：打 macOS 包

进入 `apps/desktop` 目录后执行（脚本会先 `electron-vite build` 再 `electron-builder --mac`）：

```bash
cd apps/desktop
pnpm dist:mac           # 按当前机器架构打包（Apple Silicon → mac-arm64）
```

需要指定架构时：

```bash
pnpm dist:mac:arm64
pnpm dist:mac:x64
```

产物位于 `apps/desktop/release/`，主要文件：

```text
Nexus-<version>-mac-arm64.dmg
Nexus-<version>-mac-arm64.zip
```

### 第 4 步：复制 dmg 与 zip 到本地暂存目录

回到仓库根目录后执行（`archive/release/` 已 git 忽略，产物不入库；发布服务从这里读取）：

```bash
mkdir -p archive/release
cp apps/desktop/release/Nexus-<version>-mac-arm64.dmg archive/release/
cp apps/desktop/release/Nexus-<version>-mac-arm64.zip archive/release/
```

（把 `<version>` 换成实际版本号；架构不同时同步替换 `arm64`/`x64`。）

### 第 5 步：更新宣传站的下载版本号

`archive/website/index.html` 里的下载链接写死了版本号，发布前**必须同步更新**为新版本，否则页面会 404。

把该文件中所有 `Nexus-<旧版本>-...` 的下载地址改为 `Nexus-<version>-...`（共 6 处）：

```text
Nexus-<version>-mac-arm64.dmg / .zip
Nexus-<version>-mac-x64.dmg   / .zip
Nexus-<version>-win-x64.exe   / .zip
```

快速核对（应无旧版本号）：

```bash
grep -oE 'Nexus-[0-9][^"]*' archive/website/index.html
```

### 第 6 步：上传产物并发布前端页面

由发布服务完成两件事：

1. 把 `archive/release/` 的产物上传到 `https://www.so-better.cn/nexus-harness/release/`；
2. 把 `archive/website/` 发布到 `https://www.so-better.cn/nexus-harness/`。

```bash
# 发布服务实现后替换为实际入口；服务就绪前手动上传
pnpm release:publish
```

上传后核对下载链接可访问（应返回 200）：

```bash
curl -I https://www.so-better.cn/nexus-harness/release/Nexus-<version>-mac-arm64.dmg
```

### 第 7 步：提交并推送

先检查工作区，只提交源码与文案改动（版本号、两个 CHANGELOG、`archive/website` 版本号等）；**产物不入库**（`archive/release/` 已忽略）：

```bash
git status
git add -A
git commit -m "chore(release): v<version>"
git push
```

---

## 二、Windows 发布（在 Windows 机器上执行）

> 只打 Windows 包，不重复打 mac。若版本号/CHANGELOG 已在 mac 步骤中改好并推送，直接执行第 3 步即可；否则先做第 1、2 步。

### 第 1 步：修改版本号

同 mac 步骤：用 `npm pkg` 同步 `apps/desktop/package.json` 与根 `package.json` 的 `version`。

### 第 2 步：更新 CHANGELOG（两个文件）

同 mac 步骤：`CHANGELOG.md` 与 `CHANGELOG.zh-CN.md`。

### 第 3 步：打 Windows 包

进入 `apps/desktop` 目录后执行：

```bash
cd apps/desktop
pnpm dist:win           # 脚本会先 build 再 electron-builder --win（x64）
```

需要显式指定 x64 时：

```bash
pnpm dist:win:x64
```

产物位于 `apps/desktop/release/`，主要文件：

```text
Nexus-<version>-win-x64.exe   # NSIS 安装包
Nexus-<version>-win-x64.zip   # 免安装压缩包
```

> zip 目标已配置在 `apps/desktop/package.json` 的 `build.win.target`；若缺失，请确认该处同时包含 `nsis` 与 `zip`。

### 第 4 步：复制 zip 与 exe 到本地暂存目录

回到仓库根目录后执行（`archive/release/` 已 git 忽略，产物不入库；发布服务从这里读取）：

```powershell
if (!(Test-Path archive\release)) { New-Item -ItemType Directory archive\release | Out-Null }
copy apps\desktop\release\Nexus-<version>-win-x64.exe archive\release\
copy apps\desktop\release\Nexus-<version>-win-x64.zip archive\release\
```

### 第 5 步：更新宣传站的下载版本号

`archive/website/index.html` 里的下载链接写死了版本号。若 mac 步骤已同步为同一版本可跳过；当前版本不同则把其中 `Nexus-<旧版本>-...` 全部改为 `Nexus-<version>-...`（6 处）。

```bash
grep -oE 'Nexus-[0-9][^"]*' archive/website/index.html
```

### 第 6 步：上传产物并发布前端页面

由发布服务把 `archive/release/` 的产物上传到 `https://www.so-better.cn/nexus-harness/release/`，并把 `archive/website/` 发布到 `https://www.so-better.cn/nexus-harness/`。

```bash
# 发布服务实现后替换为实际入口；服务就绪前手动上传
pnpm release:publish
```

### 第 7 步：提交并推送

先检查工作区，只提交源码与文案改动；**产物不入库**（`archive/release/` 已忽略）：

```bash
git status
git add -A
git commit -m "chore(release): v<version> (win)"
git push
```

---

## 产物与目录一览

| 路径                    | 说明                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------ |
| `apps/desktop/out/`     | `electron-vite build` 的编译产物（打包中间件，已忽略）                               |
| `apps/desktop/build/`   | 打包资源（图标等，`buildResources`）                                                 |
| `apps/desktop/release/` | `electron-builder` 最终产物（已忽略，不入库）                                        |
| `archive/release/`      | 本地发布暂存：mac `.dmg`/`.zip`，win `.exe`/`.zip`（已忽略，不入库；发布服务上传源） |
| `archive/website/`      | 宣传站静态页；由发布服务发布，`index.html` 下载链接写死版本号                        |

## 注意事项

- **宣传站下载版本号**：`archive/website/index.html` 的下载链接形如 `Nexus-<version>-mac-arm64.dmg`，写死版本号；每次发布前必须同步为新版本，否则页面下载 404。mac 与 Windows 同一版本只需更新一次。
- **产物不入库**：`archive/release/` 已被根 `.gitignore` 的 `release/` 规则忽略，产物由发布服务上传到服务器，不提交进 git，避免上百 MB 二进制持续膨胀仓库。
- **发布服务**：`pnpm release:publish` 为占位入口，独立 Node 服务实现后接入；服务负责上传 `archive/release/` 产物并发布 `archive/website/`。服务就绪前，产物与网站需手动上传到 `www.so-better.cn`。
- **macOS 未签名/未公证**：当前配置未做 codesign/notarize，用户首次打开可能被 Gatekeeper 拦截（右键 →“打开”，或 `xattr -dr com.apple.quarantine /Applications/Nexus.app`）。后续可接入签名与公证。
- **架构**：不指定时按当前机器架构打包（Apple Silicon → `mac-arm64`）；Windows 默认 `x64`。在 Apple Silicon 上交叉打 `dist:mac:x64` 时，需确认原生模块（`node-pty`、`@napi-rs/canvas`）按 x64 重建；建议在 Intel 机器上打包，或打包后在 Intel 机器实测启动，避免把 arm64 的 `.node` 打进 x64 包导致运行崩溃。
- **发布前自检**：`pnpm typecheck`、`pnpm test`、`pnpm lint` 全绿；安装一次产物并跑通关键流程（启动、会话、工具调用、审批、终端、插件）。
- **版本显示**：应用内“关于”/设置页显示版本取自 `app.getVersion()`（即 `apps/desktop/package.json` 的 `version`），务必与 CHANGELOG 小节一致。
