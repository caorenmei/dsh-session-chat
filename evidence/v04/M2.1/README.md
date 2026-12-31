# M2.1 · Host and Web bootstrap · 2026-12-31

Implementation evidence for the assembly portion of UC-01 and UC-16. Gate 2 remains pending independent review. No group features, tools, RPC, identity, storage, agent ownership or UI. No contract changes. The package is private.

## Reproduce

Run from the repository root on Windows with Node 25.9.0. No dependency installation or pnpm required. The Web check expects DeepSeek Harness under `%LOCALAPPDATA%\Programs\DeepSeek Harness`.

```powershell
node --run build
node --run test
node --run check
node scripts/stage.mjs
node scripts/m21-inventory.mjs
```

The source build imports the ESM Host and evaluates the classic browser entry with a simulated loader. No generated bundle. [Combined check output](check.txt) records the build and 7 passed, 0 failed. The separate build and test commands also passed. [Stage output](stage.txt) contains only selected runner fields. Repeating the commands leaves these snapshots intact. [SHA256SUMS](SHA256SUMS) covers the root manifests, product files, scripts, tests and these evidence files except itself. Hashes use exact LF bytes. After intentionally replacing evidence, regenerate with `node scripts/m21-inventory.mjs --write`.

## Installed DSH check

[Runner](../../../scripts/stage.mjs) creates a fresh ignored `.tmp/v04-m21-*` home on each invocation. Final home was `.tmp/v04-m21-egXbak`. The runner copies package.json and the explicit files list into `profiles/web/node_modules/@dsh-groups/plugin`, lists it after base and Web in the isolated profile and supplies empty profile Cordis files. The product patch inserts one row with ID `dsh-groups`.

The installed Electron executable runs in Node mode with `--expose-internals --require <scripts/isolated.cjs> <dsh-desktop-host/lib/cli.js> --profile web --host 127.0.0.1 --port 0 --no-open`. An environment allowlist redirects DSH_HOME, user home, AppData, temp and cwd into scratch. The [preload](../../../scripts/isolated.cjs) checks the home and DSH version and restricts Node socket names to loopback. This is process-level isolation, without OS network confinement. Scratch profiles contain generated secrets and must stay private. The CLI URL and cookie are used in memory only by the runner. No current profile, real account, model or external provider was used.

- DSH 0.4.0-rc.2, Electron Node v24.22.3. Host bootstrap ready once before the Web announcement on 127.0.0.1 port 56932. Anonymous GET / returned 401.
- Using the isolated CLI login URL, the runner obtained the Web HTML and fetched the advertised revisioned module. HTTP 200 and the response contained the staged Client source. An exploratory unversioned direct request returned 404. The installed loader advertises `plugins/??@dsh-groups/plugin/client.js&rev=…`.
- Closing the runner's stdin pipe triggers the CLI's SIGTERM handler via the preload. Host disposed once. PID 30248 exited with code 0, no signal. A new TCP connection returned ECONNREFUSED. The ten-second forced termination fallback was unnecessary.

## Startup finding and limits

An earlier eager lookup in `.tmp/v04-m21-o57842` failed with `dsh-groups (@dsh-groups/plugin): RemoteError: Unknown agent preset: standard`. The Host disposed and the CLI still announced Web. Registry injection alone does not establish preset availability. The final bootstrap exposes a lazy standard-preset resolver to initializers, propagates lookup errors and rejects unexpected IDs. No preset is requested during empty assembly. Real preset resolution and mounting remain unverified here.

[Unit tests](../../../tests/bootstrap/bootstrap.test.mjs) exercise manifest drift, fake Cordis effect cleanup, sequential startup, cancellation, lazy preset lookup, failure, reload and global keys. Initializers must register resources through ctx.effect and respect the abort signal. Bootstrap readiness covers only completion of these initializers. It establishes no agent handle or session ordering guarantee. The fake Web loader owns the factory registration. Disposing its context removes the diagnostic effect and leaves slots untouched. Client execution and disposal were tested only in a VM. Browser, Desktop, HMR, manager disable/re-enable, release installation and full UC-01/16 remain outside this check.
