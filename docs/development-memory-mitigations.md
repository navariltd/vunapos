# Local development memory mitigations — 2026-12-17

Related tracking: DEF-032 in `deferred-work.md`. These are local machine
settings, not application or CI changes. Do not mark stability fixed until
an isolated APK build and normal development session complete without kills.

## Applied settings

- `/home/manu/.gradle/gradle.properties`: two workers, no parallel project
  execution, existing 2Gi JVM heap / 512Mi metaspace budget, one-minute daemon
  idle timeout. This file applies to all Gradle projects for this user.
- `/home/manu/.gradle/init.d/vunapos-memory.gradle`: adds `--max-workers 2`
  to React Native's Expo bundling invocation only for
  `/home/manu/projects/vunapos_mobile-shifts/android`. Gradle worker limits
  alone do not constrain Metro's separate pool. Explicit existing Metro
  arguments are preserved. This does not constrain standalone Expo commands.
- `/home/manu/.config/Code/User/settings.json`: Pylance indexing disabled,
  diagnostics limited to open files, generated/native-build and dependency
  directories excluded from VS Code file watching. Imported Python files may
  still be analyzed. These settings do not stop Frappe/Vite/Metro watchers.

The VS Code settings backup is
`/home/manu/.config/Code/User/settings.json.before-memory-tuning-20261217`.
No extensions were disabled, services stopped, caches deleted, or Linux OOM
protection changed. No editor reload was forced. Existing source edits remain.

## Validation and next workload

Settings JSONC parsed successfully. Expo's installed CLI accepts `--max-workers`.
Gradle help succeeded, including a second run confirming workers=2,
parallel=false and Metro args=[--max-workers, 2]. No systemd-oomd kills were
recorded in the current boot at the validation check. Memory pressure was
nonzero during configuration, so full-build stability remains unproven.
Validate Gradle configuration without compiling an APK:

```bash
ANDROID_HOME=/home/manu/Android/Sdk ./gradlew help --offline --console=plain -PvunaposMemoryReport=true
```

Run from the native checkout's `android` directory. The report should show
two Gradle workers, parallel=false and Metro arguments `--max-workers, 2`.
Follow-up restaurant work completed three sequential APK builds (62, 55 and
70 seconds) plus bounded web/native checks without a recorded OOM kill in the
current boot. Memory pressure rose during the last build and swap remained in
use; keep the limits in place. This is not yet sustained stability certification.

For subsequent work, run heavyweight builds and test suites sequentially.
Native npm test already uses Jest `--runInBand`; use `--maxWorkers=2` for web
Vitest runs and `--max-workers 2` for standalone Expo start/export commands.
Use only the attached device's ABI when making a local device test APK.
Monitor `/proc/pressure/memory`, `free -h`, and the systemd-oomd journal during
the next isolated build. Worker and heap limits are not a whole-machine memory
cap; browser processes, native compilers and services still need headroom.

## Rollback

- Remove only the added Pylance and watcher settings, comparing against the
  backup; do not overwrite subsequent unrelated editor preference changes.
- Remove the new Gradle properties or adjust their limits after a RAM upgrade.
- Remove the local `vunapos-memory.gradle` init script to restore the project's
  original bundling defaults. Neither local Gradle file existed beforehand.

References: [Gradle build environment](https://docs.gradle.org/current/userguide/build_environment.html)
and [VS Code Python settings](https://code.visualstudio.com/docs/python/settings-reference).
