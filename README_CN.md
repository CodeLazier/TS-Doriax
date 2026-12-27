# TS-Doriax

[English](README.md) | [简体中文](README_CN.md)

**TS-Doriax** 为 **Doriax 引擎**带来无缝、一体化的 **TypeScript** 开发体验。让你在享受强类型检查、完整引擎智能提示、链式数学运算与源码级断点调试的同时，获得与引擎原生脚本完全一致的流畅操作体验。

---

## 为什么使用 TypeScript？

- **更现代的语法与静态类型**：在写代码阶段即可提前发现拼写、类型不匹配和接口改动问题，代码结构更清晰，非常适合中大型项目的长期迭代与重构维护。
- **更强的生态与顶级开发工具链**：拥有成熟完善的工具链与业界一流的语言服务（LSP），带来丝滑的智能补全、精准跳转定义、安全全局重命名与优秀的 IDE 体验。
- **更广的使用面与更出色的 AI 编程效果**：TypeScript 拥有庞大的开发者基数与严格的类型约束，配合完整的引擎 API 声明，AI 编程助手能生成更准确、更贴合要求、返工更少的代码。

---

## 为什么选择 TS-Doriax？

- **原生级融入体验**：直接通过 Doriax 原生的 **Resources**、**Add Script** 与 **ScriptComponent** 完成 `.ts` 脚本的新建、挂载、属性编辑、重命名与删除，无需学习额外面板。
- **清爽无干扰的项目视图**：资源管理器中只呈现整洁的 TypeScript 源文件，编译产物全程在幕后自动管理，不弄乱项目目录。
- **实时响应的开发流**：后台增量编译自动运行，保存 `.ts` 后实体的属性面板（Properties）自动刷新，随时准备运行。
- **Play、Debug 与导出全程护航**：点击 **Play**、**Debug** 或 **Export** 时自动保存未保存的脚本并确保编译最新，存在错误时立即拦截，杜绝运行旧代码或导出带错包体。
- **源码级 `.ts` 断点调试**：无论是在 Doriax 内置代码编辑器，还是在 VS Code 中，都可以直接在 `.ts` 代码里打断点、单步执行并查看调用栈与变量。
- **开箱即用、跨平台支持**：支持 **Windows、macOS 与 Linux**，离线即装即用，无需在游戏项目中安装庞大的 `node_modules`。

---

## 核心功能

- **一键初始化开发环境**：点击 **Setup TypeScript Environment**，自动完成项目 TypeScript 配置、完整引擎 API 类型提示与 VS Code 环境配置。
- **编辑器原生融合**：
  - 在资源管理器中为 `.ts` 文件显示专属 `TS` 图标。
  - 为 Doriax 内置代码编辑器提供 TypeScript 语法着色与直接打断点能力。
  - 支持直接将 `.ts` 文件拖放到场景视图中的实体上完成挂载。
- **无感高效的编译体验**：
  - 自动在后台运行增量编译，改完即编。
  - 支持菜单 **Plugins → TS-Doriax → Compile Project**（可在设置中按需开启并自定义快捷键）以及 **Force Full Recompile** 随时全量重编。
  - 与 VS Code 自动协调去重，避免重复监听冲突。
  - 支持显示编译耗时（可按需关闭，错误始终强制提示）；单次编译超时自动提示。
- **完整引擎类型与链式数学运算**：内置完整的 Doriax 引擎 API 声明，并为向量、矩阵、四元数与平面提供优雅的 `.add()`、`.sub()`、`.mul()`、`.div()`、`.unm()` 链式运算。
- **一键配置 VS Code 调试**：随插件附带官方 Doriax Debugger 扩展并支持一键安装，开箱即可在 VS Code 按 `F5` 调试。
- **无损配置同步**：更新工作区时会保留你在 `tsconfig.json` 中的自定义配置；若检测到手动修改与核心配置冲突，会自动取消同步并清晰提醒，绝不粗暴覆盖。

---

## 环境要求

- **Doriax 编辑器 0.9+**（支持原生插件脚本类型与调试器）
- **Node.js 18 或更高版本**（已加入系统 `PATH`，或在插件设置中通过 **Browse** 手动指定）

---

## 安装与快速上手

### 1. 安装插件

**推荐方式 — 全局插件库安装**（安装一次即可在所有项目自动生效，无需每次信任提示；对未使用 TS 的项目完全静默零干扰）：

从 [GitHub Releases](https://github.com/CodeLazier/TS-Doriax/releases) 下载发行包，将 `TS-Doriax` 文件夹解压至：
- **Windows**：`%APPDATA%\Doriax\plugins\TS-Doriax`
- **macOS**：`~/Library/Application Support/Doriax/plugins/TS-Doriax`
- **Linux**：`~/.config/doriax/plugins/TS-Doriax`

*（也可单项目安装：将 `TS-Doriax/` 复制到 `<项目目录>/plugins/TS-Doriax`，打开项目时点击信任即可。）*

如果 Doriax 编辑器已经打开，点击 **Project → Reload Plugins** 立即启用。

### 2. 初始化并创建第一个脚本

1. 打开 **Plugins → TS-Doriax Settings**。
2. 点击 **Setup TypeScript Environment**。
3. 在项目的 Lua 目录内原生创建或挂载 `.ts` 脚本：
   - 在 **Resources** 面板右键 → **New → TypeScript**；或
   - 选中实体 → **Add Component → Script → New Script → TypeScript**（或 **Attach existing** 直接选择已有 `.ts`）。
4. 点击 **Play** 或 **Debug**，编辑器会自动保存代码、完成编译并运行最新逻辑。

---

## TypeScript 断点调试指南

项目初始化后默认开启调试映射，断点和调用栈均可直接定位到 `.ts` 源文件。

### 在 Doriax 内置代码编辑器中调试
1. 在 **Resources** 面板双击任意 `.ts` 文件打开。
2. 点击行号左侧或按 `F9` 直接在 `.ts` 代码行打断点。
3. 点击场景工具栏的 **Debug**，命中断点后即可在 `.ts` 源码中单步执行、查看调用栈与变量。

### 在 VS Code 中调试
1. 在 Doriax 编辑器开启 **Edit → Editor Settings → Desktop → External Debugger**（默认端口 `3675`）。
2. 在 **Plugins → TS-Doriax Settings → Debugging (Built-in & VS Code)** 中点击 **Install Bundled VS Code Debugger**，然后重启 VS Code。
   > *推荐提示*：待官方 Doriax Debugger 正式上架 VS Code 扩展市场后，推荐优先通过 VS Code 市场安装官方版以获取自动更新。
3. 通过 **Plugins → TS-Doriax → Open Project in VS Code** 打开项目，在 `.ts` 文件中打断点，选择 **Debug Scene (Doriax)**（或 **Attach to Doriax**）并按 `F5` 即可。

---

## 脚本示例与链式数学运算

新建脚本默认自带开箱即用的模板（默认简洁无分号风格，可在 **Advanced** 中开启分号）：

```ts
import {
    Engine,
    Object,
    RegisterEngineEvent,
    Scene,
    type LuaScript,
} from "doriax_tstl"

class Box implements LuaScript {
    scene!: Scene
    entity!: number

    properties = [
        { name: "speed", displayName: "Rotation Speed", type: "float", default: 300.0 },
        { name: "isActive", displayName: "Is Active", type: "bool", default: true },
    ]

    speed = 0
    isActive = true
    private obj!: Object
    private angle = 0

    init(): void {
        this.obj = new Object(this.scene, this.entity)
        RegisterEngineEvent(this, "onUpdate")
    }

    onUpdate(): void {
        if (!this.isActive) return
        this.angle += this.speed * Engine.deltatime
        this.obj.setRotation(0, this.angle, 0)
    }
}

export = new Box()
```

常用数学类型（`Vector2`、`Vector3`、`Vector4`、`Matrix4`、`Quaternion`、`Plane`）均支持流畅的链式写法：

```ts
const v0 = new Vector3(1, 0, 0)
const v = new Vector3(0, 2, 3)
const result = v.add(new Vector3(4, 5, 6)).sub(v0).mul(2).unm()
```

---

## 设置项与快捷键一览

打开 **Plugins → TS-Doriax Settings**：

- **Generate source maps (TS debugging)**：开启 `.ts` 源码级断点调试（默认开启；正式导出游戏时不会打入调试文件）。
- **Show compile success & timing logs**：在 Output 面板显示每次编译成功数量与耗时（默认开启；编译错误始终显示）。
- **Debugging (Built-in & VS Code)**：查看 VS Code 调试扩展状态并一键安装。
- **Workspace Maintenance**：
  - **Sync / Update Workspace**：刷新引擎类型声明与 VS Code 配置，并无损合并 `tsconfig.json`（保留自定义项；遇冲突自动取消并提醒）。
  - **Force Full Recompile**：执行全量强制重新编译，不影响实体上已挂载的脚本绑定。
- **Advanced (User Settings)**：
  - **Use ts script template**：控制新建 `.ts` 时是否填入默认模板。
  - **Use semicolons (template & VS Code)**：切换新建模板与 VS Code 格式化是否使用分号（默认关闭）。
  - **Enable Compile Project shortcut / Compile shortcut**：按需启用并自定义 **Compile Project** 的全局快捷键，例如 `Ctrl+Shift+B`（默认关闭）。
  - **Node executable / VS Code executable**：可选路径覆盖，点击 **Browse** 即可选择。
  - **Fallback package manager**：仅在安装或升级插件内置工具链时使用的包管理器（`npm`、`pnpm`、`yarn`、`bun`）。
  - **Reinstall / Update Toolchain** 与 **Reset Settings**。

**主栏控制与菜单**：
- **Watch Mode 开关**（位于 **TS-Doriax Settings** 主操作栏的 **Pause Watch / Resume Watch** 按钮，或菜单 **Plugins → TS-Doriax → Toggle Watch Mode**）：随时暂停后台监听以直接查看、手改或调试生成的 Lua（暂停期间点击 **Play** 也不会覆写现有 Lua，并会在日志提醒），一键恢复监听。
- **Plugins → TS-Doriax → Compile Project**（可在 **Advanced** 设置中按需启用并自定义快捷键）
- **Plugins → TS-Doriax → Open Project in VS Code**
- **Plugins → TS-Doriax → Tools → Generate TS Declarations from Lua...**：选择任意 LuaLS 声明文件、普通 Lua 模块或整个目录（例如第三方插件的 `lua/` 目录），一键提取生成 TypeScript 类型声明至 `.ts-doriax/types/lua-imports/`，不触碰任何已有代码与配置。

---

## 自定义模块与第三方库使用指南

### 自定义 TypeScript 模块
你可以在项目的 Lua 目录下按模块自由组织公共代码（例如 `utils/math.ts`），在其他脚本中直接 `import` 使用。运行和导出游戏时，所有被引用到的模块都会自动打包，无需任何额外配置。

### 引入第三方 npm 包
1. 在游戏项目根目录执行 `npm init -y` 与 `npm install <包名>`。
2. 在 `.ts` 脚本中按常规方式 `import` 即可（导出游戏时会自动排除 `node_modules`）。
3. **兼容性提示**：纯 TypeScript 工具库、数学/状态机库以及 `@types/*` 类型包均可顺畅使用；依赖 Node.js 系统能力（如 `fs`、`http`、`Buffer`）或浏览器网页接口（如 `window`、`document`）的包无法在游戏运行时中执行。

### 调用第三方 Lua 库与原生插件（Lua → TS 声明自动生成）
如果你想在 TypeScript 中带完整补全地调用已有的第三方 `.lua` 库、LuaLS 声明文件，或其他 Doriax 原生插件 `lua/` 目录下的封装模块：

1. 点击菜单 **Plugins → TS-Doriax → Tools → Generate TS Declarations from Lua...**。
2. 选择 **Single File (.lua)**（单文件）或 **Folder (batch .lua)**（整目录批量），浏览选中目标 `.lua` 文件或文件夹（例如某个插件的 `lua/` 目录）。
3. 选择 **Declaration mode**（声明模式，通常保持默认 **Auto-detect** 即可），点击 **Generate TS Declarations**。
4. 生成的声明文件统一存放在 `.ts-doriax/types/lua-imports/`，VS Code 与编译器立即可识别，绝不会修改你已有的任何代码、`tsconfig.json` 或手工编写的 `.d.ts` 文件。

#### 三种声明模式（Declaration Mode）的区别
| 模式 | 适用场景 | 在 TypeScript 中的用法 |
| :--- | :--- | :--- |
| **Auto-detect**（默认推荐） | 大多数情况直接使用即可。文件包含 `return` 导出表时自动按 **Lua Module** 处理；纯 `---@meta` 或全局脚本自动按 **Global** 处理。 | 依自动识别结果按下方对应方式使用。 |
| **Lua Module (import)** | 适用于需要通过 `require(...)` 加载的 Lua 模块（例如第三方 Lua 工具库、其他原生插件的 `lua/` 封装模块）。默认直接按 Lua 文件名生成声明文件（例如 `foo.lua` → `foo.d.ts`），不附加目录前缀，由你自行按文件实际所在目录编写 `import` 路径（需要时也可手动填写 **Module name / prefix**）。 | `import * as foo from "scripts/foo"`、`import * as foo from "./scripts/foo"` 或 `import * as bar from "MyPlugin/bar"` |
| **Global (ambient)** | 适用于无需 `require(...)`、已在 Lua 全局环境中直接可用的类、函数或常量（例如全局 `---@meta` 声明文件）。 | 无需 `import`，直接全局调用（如 `new CustomVec2(1, 2)`、`initSdk(...)`）。 |

#### 支持的 LuaLS / LuaCATS 注解与普通 Lua 说明
工具对带 LuaLS / LuaCATS 注解的文件还原度最高，同时也兼容未写注解的普通 Lua 模块：

- **类与字段**：`---@class`（支持继承 `: Base` 与泛型 `<T>`）、`---@field`（支持可选 `?` 及 `[string]` 等索引字段）、`---@type`。
- **函数、重载与多返回值**：`---@param`（支持可选 `?` 与 `...` 可变参数）、`---@return`（支持单返回值以及多返回值解构，如 `const [ok, err] = fn()`）、`---@overload`（函数重载与构造函数签名）、`---@generic`。
- **类型别名、枚举与运算符**：`---@alias`（支持单行及多行 `---|` 字面量联合）、`---@enum`（数字或字符串枚举）、`---@operator`（支持 `add`、`sub`、`mul`、`div`、`unm` 等，转为 `a.add(b)`、`a.neg()` 等运算方法）。
- **文档与元信息**：`---@meta`、`---@deprecated` 及普通 `---` 文档注释（会保留为 IDE 悬停提示）。
- **无注解的普通 Lua 文件**：即使完全没有写 LuaLS 注释，也会自动识别模块导出表（`return M` / `return { ... }`）、区分点号 `.` 函数与冒号 `:` 方法、提取参数名与基础字面量常量（数字、字符串、布尔）；未标注类型的参数和返回值将以 `any` 呈现，方便立即调用或按需补充类型。

#### 第三方 Lua 模块路径与使用注意点
- **`import` 路径需与项目 Lua 目录保持一致**：将第三方 `.lua` 文件放入项目的 Lua 目录（**Project Settings → Directories** 中设置，默认为项目根目录 `.`）内，在 TypeScript 中按相对于该 Lua 目录的实际位置使用标准 `/` 路径导入（编译时会自动转换为 Lua 的 `.` 模块路径）：
  - 项目 Lua 目录为 `.`，文件位于 `scripts/foo.lua` → 使用 `import * as foo from "scripts/foo"`（或 `"./scripts/foo"`）。若省略子目录直接写 `from "foo"`，虽然编译可通过，但运行时 Lua 只会在 Lua 根目录与 `lua/` 下查找，会报找不到文件。
  - 项目 Lua 目录为 `scripts`，文件位于 `scripts/foo.lua` → 使用 `import * as foo from "foo"`。
  - 调用其他 Doriax 原生插件 `lua/` 目录下的模块 → 使用 `import * as bar from "MyPlugin/bar"`。
- **Lua 原生表索引从 `1` 开始**：当无注解 Lua 库返回类型为 `any` 的原生 Lua 列表/表时，遍历或取值请遵循 Lua 的 1-based 索引习惯（例如 `for (let i = 1; i <= len; i++) { const item = list[i] }`）。
- **清理不再使用的声明文件**：删除某个 `.lua` 文件时，`.ts-doriax/types/lua-imports/` 下对应的 TS 声明文件不会自动同步删除（因为声明文件与 Lua 源文件未必是一一对应的）。声明文件不会占用导出体积，也不会被打包进最终游戏成品；如需清理，直接手动删除对应文件即可。

### 自定义 `tsconfig.json`
你可以放心在 `tsconfig.json` 中添加自定义路径别名、编译选项或 `extends` 继承配置。点击 **Sync / Update Workspace** 时插件会保留你的自定义项；若存在冲突会取消同步并列出具体冲突字段，不覆盖你的修改。

如需进一步了解全部 TypeScriptToLua 配置项与语法细节，请参阅官方文档：
- **详细配置项参考**：https://typescripttolua.github.io/docs/configuration
- **完整使用文档**：https://typescripttolua.github.io/docs/getting-started

---

## 日常使用注意事项

- **脚本需位于项目的 Lua 目录内**：请在 **Project Settings → Directories** 指定的 Lua 目录内创建或存放 `.ts` 脚本，确保编辑器正常识别和挂载。
- **更改项目 Lua 目录后**：如果在 **Project Settings → Directories** 修改了 Lua 目录，需要立即全量同步时，请点击 **Compile Project** 或 **Force Full Recompile**。
- **切换模板或分号风格后**：在设置中修改 **Use ts script template** 或 **Use semicolons** 后，点击 **Project → Reload Plugins** 即可让后续新建脚本立即采用新模板。
- **纯净导出**：`.ts` 源文件、`tsconfig.json`、`package.json`、`node_modules` 及调试映射文件都会在游戏导出时自动排除，最终产物只保留干净的运行脚本。

---

## 插件升级指南

1. 用新版 `TS-Doriax` 文件夹替换原有插件目录，在编辑器中点击 **Project → Reload Plugins**。
2. 若新版本升级了内置工具链，设置界面会自动出现 **Update Toolchain** 按钮，点击即可安全更新（若网络中断或更新失败，原有可用环境会自动完整保留）。
3. 若想把新版引擎 API 类型提示同步到已有项目，打开 **TS-Doriax Settings** 点击 **Sync / Update Workspace** 即可。

---

## 发行打包与本地安装（维护者适用）

在仓库根目录打开终端运行以下命令。压缩包版本号会自动读取 `TS-Doriax/doriax-plugin.yaml`，并同时生成 `.zip` 与 `.tar.gz` 两种格式输出至 `dist/` 目录：
- **完整离线版（`TS-Doriax-v<版本号>.zip` / `.tar.gz`）**：内置完整工具链，解压即可离线使用。
- **轻量版（`TS-Doriax-lite-v<版本号>.zip` / `.tar.gz`）**：体积小巧，首次使用时按需自动安装工具链。

**打包命令**：

```powershell
# 1. 日常打包（同时在 dist/ 下生成完整离线版和轻量版的 .zip 与 .tar.gz 包）
node scripts/build_package.mjs

# 2. 更新引擎源码后打包（自动从本地引擎重新生成最新 API 声明并同步内置 VS Code 调试扩展后再打包）
node scripts/build_package.mjs --engine "C:\path\to\doriax"

# 3. 升级了 TS-Doriax/toolchain/package.json 里的依赖版本后强制重装依赖再打包
node scripts/build_package.mjs --force-install

# 4. 跳过依赖检查快速纯打包
node scripts/build_package.mjs --skip-install
```

**本地测试安装命令**：

```powershell
# 安装到本机 Doriax 全局插件库（所有项目自动生效）
node scripts/install_local.mjs

# 或者安装到指定某一个游戏项目的 plugins/ 目录
node scripts/install_local.mjs --project "C:\path\to\MyGame"
```

在编辑器已打开的情况下完成本地覆盖安装后，点击 **Project → Reload Plugins** 即可立即刷新生效。

---

## 开源协议与致谢

- **TS-Doriax** 基于 [MIT License](LICENSE) 开源。
- **TypeScript**（Apache-2.0）— Microsoft（https://www.typescriptlang.org/）
- **TypeScriptToLua (TSTL)**（MIT）— TypeScriptToLua Contributors（https://github.com/TypeScriptToLua/TypeScriptToLua）
- **Doriax Debugger for VS Code**（MIT）— Eduardo Doria & Contributors（https://github.com/doriaxengine/doriax）
