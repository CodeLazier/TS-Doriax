# Publishing `create-doriax-tstl`

## Package identity

```text
name:        create-doriax-tstl
version:     0.3.2
license:     MIT
visibility:  public
node:        >=18
```

## Repository metadata

```text
repository: https://github.com/CodeLazier/TS-Doriax
homepage:   https://github.com/CodeLazier/TS-Doriax
issues:     https://github.com/CodeLazier/TS-Doriax/issues
```

Change these if the package is published from a different fork.

## Prerequisites

1. Create an npm account at https://www.npmjs.com/signup
2. Enable two-factor authentication for publishing if the account requires it
3. Log in locally:

```powershell
cd C:\path\to\doriax\tstl
npm login
npm whoami
```

## Preflight

```powershell
cd C:\path\to\doriax\tstl

npm pack --dry-run
npm publish --dry-run --access public
git status --short
```

Expected package contents:

```text
LICENSE
README.md
package.json
scripts/clean.mjs
scripts/copy_module.mjs
scripts/create_project.mjs
scripts/sync_project.mjs
scripts/sync_typings.mjs
src/doriax_tstl.d.ts
src/doriax_tstl.lua
```

The editor plugin is not part of this package. It lives in:

```text
https://github.com/CodeLazier/TS-Doriax-Editro-Plugin
```

Expected tarball:

```text
create-doriax-tstl-0.3.2.tgz
package size:   ~46 KB
unpacked size:  ~250 KB
entry count:    10
```

## Publish

```powershell
npm publish --access public
```

If npm asks for a one-time password:

```powershell
npm publish --access public --otp 123456
```

## Verify

```powershell
npm view create-doriax-tstl version
npm view create-doriax-tstl dist-tags
npm view create-doriax-tstl repository.url
```

Then test in a clean directory:

```powershell
npm create doriax-tstl@latest -- --project C:\path\to\TestGame
```

## Notes

- `publishConfig.access` is already `public`.
- `private` is not set.
- `LICENSE` is included.
- The package has no production dependencies; TypeScript and TSTL are
  `devDependencies` for the repository toolchain only.
- The scaffold itself needs Node.js 18 or newer.
- The generated workspace installs its own TypeScript/TSTL dependencies.
- Python is not required to use the scaffold.

## Before publishing, review

- [ ] npm account and login work
- [ ] package name is available
- [ ] version `0.3.2` is the intended first release
- [ ] repository/homepage URLs are correct
- [ ] `LICENSE` copyright holder is correct
- [ ] README describes the current UI/menu name `TS-Doriax`
- [ ] `npm publish --dry-run` passes
- [ ] generated project can build locally
