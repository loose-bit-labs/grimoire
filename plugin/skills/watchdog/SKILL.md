---
name: watchdog
description: Triage a "watchdog @ host" Discord DM, or tune what the watchdog reports. Use when a user service is crash-looping, failed, spamming errors or filling the disk with logs, when the user says "the watchdog says…" or "is anything broken on this box?", or to ignore or re-threshold an alert.
argument-hint: "[service or log name] | ignore <name> | test"
version: 1.0.0
allowed-tools: [Bash, Read, Edit]
---

# THE WATCHDOG

You find out why a service went bad, fix the cause, and prove it stays fixed.

## Arguments

- none: check for anything broken right now
- `<service or log name>`: triage that one
- `ignore <name>`: stop reporting it
- `test`: send a test DM

## How it works

`grim watchdog` runs from `grim-watchdog.timer` every 5 minutes on the KB host. It covers that host's systemd **user** services and every `*.log` under `~/data/logs`. One DM when something breaks, a daily reminder while it stays broken, one when it clears.

| DM says | Trigger (default) |
|---|---|
| has failed | unit is in the `failed` state |
| keeps crashing | 3+ restarts in a rolling hour |
| errors logged | 30+ pino error/fatal lines in a rolling hour |
| has grown to | log is 500 MB or more |

It does not see: other hosts, system units, a service that is up but slow or stuck without logging errors, or the host itself being down.

## Triage

1. See the current picture without sending or saving anything:
   ```bash
   grim watchdog --dry-run
   ```
   It prints only what is new. Everything already reported is under `open` in `~/.local/state/grimoire/watchdog.json`.
2. Find where the unit logs. A `StandardOutput=append:` file means the journal holds only the restarts, not the error:
   ```bash
   systemctl --user cat <unit> | grep -E 'Exec|Standard|WorkingDirectory'
   systemctl --user show <unit> -p ActiveState,NRestarts,Result
   ```
3. Read the last error from that file or from `journalctl --user -u <unit> -n 40 -o cat`. Mask tokens in anything you show.
4. Check the usual causes first:
   - `ENOENT … 'lbl/<role>'` or `missing config entry @(lbl/<role>)`: `use.<role>` or its endpoint is missing from `config/lbl-config.json`. Add it there, then `grim config sync`.
   - `Cannot find module`: the unit points at a file that was moved or retired. Check `git log --diff-filter=DR -- '*<file>*'` before recreating it.
   - `EADDRINUSE`: two services claim one port.
5. Fix the cause, restart the unit, then confirm `NRestarts` stays at 0 for several minutes. `active` alone proves nothing: a looping unit is briefly active on every try.
6. The "cleared" DM arrives once the crashes are more than an hour old. Do not edit the state file to force it.

## Tuning

Edit `~/.config/grimoire/watchdog.json`: `ignore` is a list of regexes matched against unit names (`foo.service`) and log paths relative to `~/data/logs`. Thresholds: `restartsPerHour`, `errorsPerHour`, `maxLogMb`, `remindHours`. No restart needed. Ignore something only when the user says it is expected.

## Rules

- Never put the config's `channelId` or any bot token in the repo, the KB, or a reply.
- Before restarting a bot that has been down a long time, tell the user: it goes live on Discord again.
- Trim an oversized log in place (`tail -c`, truncate, write back). Deleting it leaves the running service writing to an invisible file.
- No DMs at all? Run `grim watchdog --test` and check `systemctl --user list-timers grim-watchdog.timer`.

## Tone

Short and factual: what broke, why, what you changed, how you know it holds.
