# TS-Doriax

[English](README.md) | [简体中文](README_CN.md)

**TS-Doriax** brings a seamless, first-class **TypeScript** workflow to the **Doriax Engine**. Write strongly typed game scripts with full autocomplete, chainable math operations, and source-level breakpoint debugging—while enjoying the exact same natural experience as native Doriax scripts.

---

## Why TypeScript?

- **Modern Syntax & Static Typing**: Catch typos, mismatched types, and broken references before running the game—keeping medium and large projects clean, structured, and easy to refactor over time.
- **Rich Ecosystem & First-Class Tooling**: Benefit from a mature ecosystem with an industry-leading Language Server (LSP), instant autocomplete, safe symbol renaming, go-to-definition, and polished IDE support.
- **Broad Adoption & Better AI Coding**: TypeScript is one of the most widely used languages in the world; combined with complete engine type definitions, AI coding assistants produce far more accurate, engine-compliant code with fewer iterations.

---

## Why TS-Doriax?

- **Feels Built Into Doriax**: Create, attach, edit, rename, and delete `.ts` scripts directly through Doriax's native **Resources**, **Add Script**, and **ScriptComponent** workflows.
- **Clean Workspace, Zero Clutter**: Your project explorer stays clean with only your TypeScript files visible—compiled outputs stay quietly out of sight in the background.
- **Instant Feedback**: Script properties appear and update in the Properties panel as you save, and incremental background compilation keeps your project continuously ready to run.
- **Always Safe to Play & Export**: Clicking **Play**, **Debug**, or **Export** automatically saves your open scripts, verifies your code, and prevents broken builds from running or shipping.
- **Debug TypeScript Directly**: Set breakpoints, step line by line, and inspect variables directly inside your `.ts` files—both in Doriax's built-in Code Editor and in VS Code.
- **Ready Offline, Cross-Platform**: Ships with everything needed for **Windows, macOS, and Linux**—no heavy project setup and no `node_modules` required in your game folder.

---

## Key Features

- **One-Step Environment Setup**: Click **Setup TypeScript Environment** once to configure TypeScript, engine API autocomplete, and VS Code support for your project.
- **Native Editor Experience**:
  - Custom `TS` file icons in the Resources window.
  - TypeScript syntax highlighting and breakpoint support inside Doriax's built-in Code Editor.
  - Drag and drop `.ts` scripts directly onto entities in the scene view.
- **Effortless Compilation**:
  - Automatic background incremental compilation as you edit.
  - Manual **Plugins → TS-Doriax → Compile Project** (with an optional customizable shortcut) and **Force Full Recompile** whenever you want a fresh rebuild.
  - Smart coordination with VS Code so duplicate watchers never conflict.
  - Clear build duration display (optional; errors are always shown) with an automatic progress notice for long-running builds.
- **Complete Engine Autocomplete & Chainable Math**: Full Doriax API type definitions, plus readable chainable math methods (`.add()`, `.sub()`, `.mul()`, `.div()`, `.unm()`) for vectors, matrices, quaternions, and planes.
- **One-Click VS Code Debugger Setup**: Includes a bundled copy of the official Doriax Debugger extension for VS Code so you can start debugging with `F5` right away.
- **Non-Destructive Config Management**: Updating your workspace preserves your custom `tsconfig.json` rules and cancels safely with a clear notice if a manual conflict is detected.

---

## Requirements

- **Doriax Editor 0.9+** (with native plugin script types and debugger support)
- **Node.js 18 or newer** (available on your system `PATH`, or selectable via **Browse** in plugin settings)

---

## Installation & Quick Start

### 1. Install the Plugin

**Recommended — Global Plugin Library** (install once, available in every project automatically with no trust prompts; stays completely silent in non-TS projects):

Download a release archive from [GitHub Releases](https://github.com/CodeLazier/TS-Doriax/releases) and extract the `TS-Doriax` folder into:
- **Windows**: `%APPDATA%\Doriax\plugins\TS-Doriax`
- **macOS**: `~/Library/Application Support/Doriax/plugins/TS-Doriax`
- **Linux**: `~/.config/doriax/plugins/TS-Doriax`

*(Alternatively, copy `TS-Doriax/` into `<YourProject>/plugins/TS-Doriax` for a single project and trust the project when prompted.)*

If Doriax is already open, click **Project → Reload Plugins**.

### 2. Initialize & Create Your First Script

1. Open **Plugins → TS-Doriax Settings**.
2. Click **Setup TypeScript Environment**.
3. Create a script anywhere inside your project's Lua directory:
   - Right-click in **Resources** → **New → TypeScript**, or
   - Select an entity → **Add Component → Script → New Script → TypeScript** (or **Attach existing**).
4. Press **Play** or **Debug**—TS-Doriax automatically saves, builds, and runs your latest code.

---

## Debugging TypeScript

Source maps are enabled by default so breakpoints and call stacks map directly back to your `.ts` files.

### In Doriax's Built-In Code Editor
1. Double-click any `.ts` file in **Resources** to open it.
2. Click the line gutter or press `F9` to place breakpoints on your TypeScript lines.
3. Click **Debug** on the scene toolbar to pause, step, and inspect variables directly in `.ts`.

### In VS Code
1. In Doriax, enable **Edit → Editor Settings → Desktop → External Debugger** (default port `3675`).
2. In **Plugins → TS-Doriax Settings → Debugging (Built-in & VS Code)**, click **Install Bundled VS Code Debugger**, then restart VS Code.
   > *Recommendation*: Once the official Doriax Debugger is published on the VS Code Marketplace, installing the official Marketplace release is recommended for automatic updates.
3. Open your project via **Plugins → TS-Doriax → Open Project in VS Code**, set breakpoints in `.ts` files, select **Debug Scene (Doriax)** (or **Attach to Doriax**), and press `F5`.

---

## Script Example & Chainable Math

Newly created scripts start with a clean, ready-to-run template (semicolon-free by default; configurable in **Advanced**):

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

Math types (`Vector2`, `Vector3`, `Vector4`, `Matrix4`, `Quaternion`, `Plane`) support fluent chaining:

```ts
const v0 = new Vector3(1, 0, 0)
const v = new Vector3(0, 2, 3)
const result = v.add(new Vector3(4, 5, 6)).sub(v0).mul(2).unm()
```

---

## Settings & Shortcuts

Open **Plugins → TS-Doriax Settings**:

- **Generate source maps (TS debugging)**: Enables source-level `.ts` breakpoint debugging in Doriax and VS Code (default: on; excluded from final game exports).
- **Show compile success & timing logs**: Displays build summary and duration in the Output panel (default: on; errors are always shown).
- **Debugging (Built-in & VS Code)**: Shows VS Code debugger status and provides one-click installation.
- **Workspace Maintenance**:
  - **Sync / Update Workspace**: Refreshes engine type definitions and VS Code configs while safely preserving your custom `tsconfig.json` settings (cancels with a clear notice if a conflict is found).
  - **Force Full Recompile**: Rebuilds all TypeScript scripts cleanly without disturbing entity script attachments.
- **Advanced (User Settings)**:
  - **Use ts script template**: Controls whether new `.ts` files start with the starter template.
  - **Use semicolons (template & VS Code)**: Toggles semicolons in script templates and VS Code formatting (default: off).
  - **Enable Compile Project shortcut / Compile shortcut**: Optionally bind a custom keyboard shortcut (e.g. `Ctrl+Shift+B`) to **Compile Project** (default: off).
  - **Node executable / VS Code executable**: Optional path overrides with **Browse** buttons.
  - **Fallback package manager**: Chooses `npm`, `pnpm`, `yarn`, or `bun` when installing or updating the bundled toolchain.
  - **Reinstall / Update Toolchain** & **Reset Settings**.

**Main Controls & Menus**:
- **Watch Mode Toggle** (**Pause Watch / Resume Watch** button in **TS-Doriax Settings**, or **Plugins → TS-Doriax → Toggle Watch Mode**): Pause background watch mode anytime to inspect or directly edit/debug generated Lua without TS-Doriax overwriting it (including when pressing **Play**, with a reminder logged), and resume with one click.
- **Plugins → TS-Doriax → Compile Project** *(optional custom shortcut in Advanced settings)*
- **Plugins → TS-Doriax → Open Project in VS Code**
- **Plugins → TS-Doriax → Tools → Generate TS Declarations from Lua...**: Select a LuaLS declaration file, a plain Lua module, or a folder (such as another plugin's `lua/` directory) to generate TypeScript declarations into `.ts-doriax/types/lua-imports/` without modifying existing project files.

---

## Using Custom & Third-Party Libraries

### Custom TypeScript Modules
Organize reusable helpers into subfolders inside your project's Lua directory (for example `utils/math.ts`) and import them normally—everything used by your scripts is included automatically when you run or export your game.

### Third-Party npm Packages
1. In your project folder, run `npm init -y` and `npm install <package-name>`.
2. Import the package in your `.ts` files as usual (`node_modules` is automatically excluded from game exports).
3. **Compatibility note**: Pure TypeScript libraries, math/utility packages, and `@types/*` packages work great. Packages that rely on Node.js system APIs (`fs`, `http`, `Buffer`) or browser DOM APIs (`window`, `document`) cannot run inside a game runtime.

### Existing Lua Libraries & Native Plugins (Lua → TS Declarations Generator)
To use an existing third-party `.lua` library, a LuaLS declaration file, or another Doriax native plugin's `lua/` wrapper in TypeScript with full autocomplete:

1. Open **Plugins → TS-Doriax → Tools → Generate TS Declarations from Lua...**.
2. Choose **Single File (.lua)** or **Folder (batch .lua)** and browse to the target file or directory (for example a plugin's `lua/` folder).
3. Select the **Declaration mode** (or leave it on **Auto-detect**) and click **Generate TS Declarations**.
4. Declarations are saved in `.ts-doriax/types/lua-imports/` and recognized by TypeScript and VS Code immediately—without modifying your existing code, `tsconfig.json`, or any hand-written `.d.ts` files.

#### Declaration Modes Explained
| Mode | When to use it | How you use it in TypeScript |
| :--- | :--- | :--- |
| **Auto-detect** *(default)* | Best for most cases. Automatically chooses **Lua Module** for files that `return` a module table, and **Global** for `---@meta` / global-only files. | Depends on detected mode below. |
| **Lua Module (import)** | For modules loaded via `require(...)`, such as third-party Lua utilities or another plugin's `lua/` wrapper. By default, the declaration file is named directly after the Lua filename (e.g. `foo.lua` → `foo.d.ts`) without adding folder prefixes—you stay in control of the `import` path matching where your `.lua` file lives (or enter a custom **Module name / prefix** if desired). | `import * as foo from "scripts/foo"`, `import * as foo from "./scripts/foo"`, or `import * as bar from "MyPlugin/bar"` |
| **Global (ambient)** | For globals already available everywhere in Lua without `require(...)` (such as `---@meta` global stub files). | Use directly without `import` (e.g. `new CustomVec2(1, 2)`, `initSdk(...)`). |

#### Supported LuaLS / LuaCATS Annotations & Plain Lua
The generator works best on annotated LuaLS / LuaCATS files and also supports plain unannotated Lua modules:

- **Classes & fields**: `---@class` (with inheritance `: Base` and generics `<T>`), `---@field` (including optional `?` and index fields like `[string]`), and `---@type`.
- **Functions, overloads & multi-return**: `---@param` (including optional `?` and `...` varargs), `---@return` (single return or native multi-return destructuring like `const [ok, err] = fn()`), `---@overload` (function overloads and constructors), and `---@generic`.
- **Types, enums & operators**: `---@alias` (single-line and multi-line `---|` union literals), `---@enum` (numeric or string enums), and `---@operator` (`add`, `sub`, `mul`, `div`, `unm`, etc., exposed as operator methods such as `a.add(b)` or `a.neg()`).
- **Documentation & metadata**: `---@meta`, `---@deprecated`, and `---` doc comments (preserved as IDE hover documentation).
- **Plain Lua without annotations**: Even without LuaLS comments, exported module tables (`return M` / `return { ... }`), dot `.` functions vs. colon `:` methods, parameter names, and basic literal constants (number, string, boolean) are extracted automatically, with unannotated parameters/returns typed as `any`.

#### Important Notes for Third-Party Lua Modules
- **Match your `import` path to the project Lua directory**: Place third-party `.lua` files inside your project's Lua directory (**Project Settings → Directories**, default `.`) and use standard TypeScript `/` paths relative to that Lua directory (the compiler automatically converts `/` to Lua's `.` module path):
  - Project Lua directory is `.` and file is at `scripts/foo.lua` → `import * as foo from "scripts/foo"` (or `"./scripts/foo"`). Writing `from "foo"` will compile cleanly, but Lua will fail to find the file at runtime unless the file is directly in the Lua root or inside `lua/`.
  - Project Lua directory is `scripts` and file is at `scripts/foo.lua` → `import * as foo from "foo"`.
  - Module inside another Doriax native plugin's `lua/` folder → `import * as bar from "MyPlugin/bar"`.
- **1-based Lua tables**: When an unannotated Lua library returns a plain Lua array/table typed as `any`, remember that Lua table indices start at `1` (for example `for (let i = 1; i <= len; i++) { const item = list[i] }`).
- **Removing unused declarations**: Deleting a `.lua` file does not automatically delete its generated declaration in `.ts-doriax/types/lua-imports/`, since a declaration file does not necessarily map one-to-one to a single Lua file. Declaration files are never included in exported game builds and take no runtime resources; if you want to clean them up, simply delete them manually.

### Customizing `tsconfig.json`
Feel free to add custom path aliases, compiler flags, or an `extends` base config in `tsconfig.json`. **Sync / Update Workspace** merges safely without erasing your customizations, and stops with a clear warning if a manual change conflicts with required project paths.

For all available compiler & transpiler options, see the official TypeScriptToLua references:
- **Configuration Options**: https://typescripttolua.github.io/docs/configuration
- **Full Documentation**: https://typescripttolua.github.io/docs/getting-started

---

## Good to Know (Tips & Best Practices)

- **Keep scripts inside the Lua directory**: Place `.ts` scripts inside your project's configured Lua directory (configured in **Project Settings → Directories**) so Doriax recognizes and attaches them cleanly.
- **After changing the project Lua directory**: If you change your Lua directory in **Project Settings → Directories**, click **Compile Project** or **Force Full Recompile** if you want an immediate full refresh.
- **Template & semicolon changes**: After toggling **Use ts script template** or **Use semicolons**, click **Project → Reload Plugins** so newly created scripts use the updated template right away.
- **Clean game exports**: Source `.ts` files, `tsconfig.json`, `package.json`, `node_modules`, and debug source maps are automatically left out of final game exports.

---

## Upgrading the Plugin & Toolchain

1. Replace your `TS-Doriax` plugin folder with the new release and click **Project → Reload Plugins**.
2. If a newer version of TypeScript or TypeScriptToLua is available, an **Update Toolchain** button appears automatically in **TS-Doriax Settings**. Updates run safely—if an update is interrupted or offline, your existing working environment remains untouched.
3. To bring updated Doriax engine API typings into an existing project, click **Sync / Update Workspace** in **TS-Doriax Settings**.

---

## Building, Packaging & Local Installation (For Maintainers)

Run commands from the repository root. Archive version numbers are read automatically from `TS-Doriax/doriax-plugin.yaml` and output into `dist/` in both `.zip` and `.tar.gz` formats:
- **Full Offline Package (`TS-Doriax-v<version>.zip` / `.tar.gz`)**: Includes the bundled toolchain—ready to use offline right after extraction.
- **Lightweight Package (`TS-Doriax-lite-v<version>.zip` / `.tar.gz`)**: Tiny archive; downloads the toolchain on demand on first use.

**Packaging commands**:

```powershell
# 1. Standard build (produces Full Offline and Lightweight .zip + .tar.gz archives into dist/)
node scripts/build_package.mjs

# 2. Build after updating Doriax engine source (regenerates latest engine API declarations and syncs the bundled VS Code debugger)
node scripts/build_package.mjs --engine "C:\path\to\doriax"

# 3. Force-reinstall bundled dependencies after updating TS-Doriax/toolchain/package.json
node scripts/build_package.mjs --force-install

# 4. Fast archive-only build (skips toolchain dependency checks)
node scripts/build_package.mjs --skip-install
```

**Local test installation**:

```powershell
# Install into Doriax's global plugin library (active across all projects)
node scripts/install_local.mjs

# Or install into a specific game project's plugins/ folder
node scripts/install_local.mjs --project "C:\path\to\MyGame"
```

After reinstalling locally while Doriax Editor is open, click **Project → Reload Plugins** to activate the new build immediately.

---

## License & Open-Source Credits

- **TS-Doriax** is licensed under the [MIT License](LICENSE).
- **TypeScript** (Apache-2.0) — Microsoft (https://www.typescriptlang.org/)
- **TypeScriptToLua (TSTL)** (MIT) — TypeScriptToLua Contributors (https://github.com/TypeScriptToLua/TypeScriptToLua)
- **Doriax Debugger for VS Code** (MIT) — Eduardo Doria & Contributors (https://github.com/doriaxengine/doriax)
