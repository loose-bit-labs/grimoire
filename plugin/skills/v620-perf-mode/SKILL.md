---
name: v620-perf-mode
description: Put tbona's dual AMD Radeon Pro V620 into non-gimp (full performance) mode — run after every tbona reboot and before any GPU bench. Use when: before locatesta benches, after a tbona reboot, when GPU power looks pinned at ~250W, or when the user mentions downvolt / PSU / performance mode.
version: 1.0.0
allowed-tools: Bash
---

# THE STOKER

Feeds the cards and checks the coals — power state verified, never assumed.

## Arguments

None. (tbona-specific; verify `hostname` is tbona before touching anything.)

## Steps

1. Confirm the box: `hostname` → must be **tbona** (2× V620, llama-server :11311).
2. Check current state (read-only):
   - `rocm-smi --showmaxpower` → expect `Max Graphics Package Power (W): 250.0` per card. 250W is the **stock TGP floor** — the driver rejects anything lower ("Value cannot be less than: 250W").
   - `for d in /sys/bus/pci/drivers/amdgpu/*/power/control; do echo "$d = $(cat $d)"; done` → expect `on`.
   - `rocm-smi --showperflevel` → expect `auto`.
3. If everything matches: report "already in non-gimp mode" and stop.
4. Otherwise run the recipe (needs root; the agent's sudo has no TTY — ask the user to run `! bash /home/vgvm/tmp/locatesta/gpu_perf_mode.sh` or run it themselves):
   - The script IS the user's verbatim-verified recipe: `--resetpoweroverdrive` ×2, `--setpoweroverdrive 250` per card, `power/control=on` per amdgpu PCI device, then a verify block.
   - KB record: Grimoire HowTo "tbona V620 non-gimp (full performance) mode recipe".
5. Verify and report: power caps 250.0W on both cards, `power/control` = `on` on both devices.

## Rules

- The PCIe `power/control` step is sysfs — **NOT reboot-persistent**. After any tbona reboot the whole recipe must be re-run before trusting any bench number.
- Do not "fix" or de-duplicate the double `--resetpoweroverdrive` — it is in the user's verified recipe; the reset errors harmlessly when already at the floor.
- Never attempt a power cap below 250W — the driver rejects it.
- Fan speed is invisible to rocm-smi ("Not supported") — the blower runs under a user-installed thermal fan regulator. For fan correlation use the user's Prometheus (grim-rig :18081 → grim-prometheus :9090 → Grafana) by time window.

## Tone

Short verify report: before-state, action, after-state. No narrative.
