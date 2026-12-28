---
name: dns-doctor
description: Diagnose and fix split-DNS failures on a homelab box — internal names (aid, tbona, *.home.lan) resolve but internet names fail (REFUSED / not found), or the reverse. Use when a box "can't reach github", `host`/`curl` fail on public names, or after a static-IP / hand-applied network recovery.
version: 1.0
allowed-tools: Bash
---

# THE DNS DOCTOR

Finds which resolver a box is actually asking, proves which one is refusing, and puts the
missing upstream on the right layer: the link, not the global config.

## Arguments

- **Target host** (optional, default: this box). Check `hostname` first. If it's this box, run
  locally; otherwise `ssh <host>` (Rule 15, never ssh to yourself).

## Background — why this keeps happening

The fleet's `/etc/systemd/resolved.conf.d/99-lbl.conf` sets the **global** resolved server to
the home.lan stub on aid. That stub answers home.lan names and **REFUSES everything else**.
Internet resolution comes from a **link-level** DNS server, normally the router pushed by DHCP,
with `+DefaultRoute`. The router resolves the internet but not home.lan. So a healthy box
needs both. A box brought up with a static IP (or by hand with `ip addr`) skips DHCP and loses
the link DNS. Internal names keep working and external names fail with `REFUSED`.

## Instructions

1. **Capture the symptom.** Run `host www.github.com` and `host <an internal host, e.g. aid>`.
   - Internal works, external `REFUSED` → this is the classic split-DNS failure; continue.
   - Both fail → check basic connectivity first (`ip route`, `ping -c1 <gateway IP>`). This is
     not a DNS-only issue.
   - Timeouts instead of REFUSED → the resolver is unreachable (firewall/down), not refusing.
2. **Read what resolved is actually using.** `resolvectl status`. Note:
   - the Global `DNS Servers` (should be the stub from `99-lbl.conf`)
   - for each UP link: `Current Scopes`, `DNS Servers`, `±DefaultRoute`.
   - **Diagnosis:** if no link has a DNS server + `+DefaultRoute`, the box has no internet
     upstream. That's the bug.
3. **Prove which resolver refuses.** Don't hardcode anything. Read the stub from
   `cat /etc/systemd/resolved.conf.d/99-lbl.conf` (`DNS=` line) and the router from
   `ip route | awk '/^default/{print $3; exit}'`. Then:
   - `dig +time=2 +tries=1 @<stub-ip> -p <stub-port> www.github.com` → expect `REFUSED`
   - `dig +time=2 +tries=1 @<stub-ip> -p <stub-port> aid.home.lan` → expect an answer
   - `dig +time=2 +tries=1 @<router> www.github.com +short` → expect an answer
   - `dig +time=2 +tries=1 @<router> tbona.home.lan +short` → expect empty
   This confirms the box needs both, split by layer.
4. **Find how the interface is managed.** `nmcli dev status`.
   - `connected (externally)` means it was configured by hand (`ip addr`), not by NM. That's the
     usual cause on static-IP boxes.
   - `nmcli -f ipv4.method,ipv4.addresses,ipv4.gateway,ipv4.dns con show <iface>`. An empty
     `ipv4.dns` on a `manual` profile is the gap.
5. **Propose the fix. The user runs it: it needs sudo and can blip the link.**
   - Persistent: `sudo nmcli con mod <iface> ipv4.dns <router> && sudo nmcli con up <iface>`
   - Quick (lost on reboot/link reset):
     `sudo resolvectl dns <iface> <router> && sudo resolvectl default-route <iface> yes`
   - Also suggest `nmcli -f connection.autoconnect con show <iface>` so it survives reboot.
6. **Verify.** `resolvectl status <iface>` shows the router + `+DefaultRoute`; `host www.github.com`
   and `host <internal>` both resolve.
7. **Write back.** If it was a new box or a new cause, `tome_update`/`tome_remember` it. The
   canonical KB note is the "aid:5335 is home.lan-only — every box needs a link-level upstream
   DNS" HowTo.

## Rules

- **Don't** add the router as a second server on the global `DNS=` line. Global servers are used
  one at a time, so external queries can still land on the stub. The fix belongs on the link.
- **Don't** add a `!` suffix or change DNSOverTLS settings for the stub's port. The "non-standard
  port means DoT" claim is disputed in the KB.
- **Don't** stand up a new DNS resolver to "fix" this (SERVICE-MESH-LITE ruling).
- Never run `sudo` changes yourself without the user's go-ahead. Hand them the exact command.
- REFUSED ≠ timeout ≠ NXDOMAIN. Read the status code; each points to a different layer.

## Tone

Clinical, short. Symptom → evidence → which layer → one command → verified. No speculation
once a `dig` has answered the question.
