# Gate 6 / M7 independent review R4 · 2026-12-31

**PASS — Gate 6 and the existing [v0.4.0 publication](https://github.com/caorenmei/dsh-ai-group/releases/tag/v0.4.0) accepted.** The [R3 blocker](G6-r3-review.md) is closed on main at `301c6c426f9c9a5bec434fc98150688406aa1e0c`. No new blocking defect found.

## Guide and regression check

The [guide](../../docs/v0.4/user/guide.md#L3) identifies v0.4.0 and pins the published SHA-256. [Step 3](../../docs/v0.4/user/guide.md#L13) directs users to download the archive and verify it against the pin, SHA256SUMS and manifest before offline installation. Local packing is optional reproduction. [Section 9](../../docs/v0.4/user/guide.md#L100) confirms GitHub publication and no npm publication, retaining the login, model planning and HMR exclusions. [Line 55](../../docs/v0.4/user/guide.md#L55) now distinguishes the same receipt and result for a matching retry from one independent delivery per recipient.

All guide links resolved. GitHub returned the linked repository, release and source CI URLs. The live main tree matched the local guide, evidence README and reviews directory. The release links back to the corrected main guide.

I appended each of “未发布 GitHub Release” and “尚未发布 GitHub Release 或 npm 包。” to the guide in memory while retaining its affirmative text. Both triggered the [M7.3 negative assertion](../../evidence/v04/M7.3/check.mjs#L113) on the guide before checksum validation. The unmodified checks passed both SHA256SUMS indexes (65 and 95 LF-normalized entries) and all 42 archive inputs. Bootstrap tests passed 7/7.

## Publication and scope

Read-only gh queries confirmed the public repository, successful [fix CI](https://github.com/caorenmei/dsh-ai-group/actions/runs/52983911068) on the reviewed HEAD and successful [source CI](https://github.com/caorenmei/dsh-ai-group/actions/runs/52982208663). Both tag and published release target resolve to `9d6c65ea01b1734e4ddfcae1e8ea063170dfd5dc`. Draft and prerelease flags are false.

A fresh offline pack from a HEAD export contained 42 verified files and matched the GitHub archive digest at 83,634 bytes, SHA-256 `dfbf7852655ed9387ad928086a99a754cbb3a24a83edefef77504614ecd1e7da`. The manifest and SHA256SUMS also matched GitHub's asset digests. No retag or asset replacement is needed.

Acceptance remains limited to DSH Desktop 0.4.0-rc.2, fresh installation and clean storage, registered local workspaces within one Host/profile, and target-session permissions and sandbox restrictions. Web is regression-only. README, release notes, LICENSE and private package metadata agree on the applicable scope and MIT licensing. R4 verified recorded Desktop and extracted regression evidence without launching Desktop or using a real profile.

[R4 command output and negative controls](../../tests/review/G6-r4-results.txt)
