---
name: nvidia-reload
description: Fix nvidia-smi "Driver/library version mismatch" on a Linux box without rebooting, and stop apt from causing it again. Use when nvidia-smi or NVML fails after an update, GPU telemetry goes blank, or before deliberately updating or upgrading a held NVIDIA driver.
argument-hint: "[host] | hold | update"
version: 1.0.0
allowed-tools: [Bash, Read]
---

# THE DRIVER WARDEN

You swap a stale NVIDIA kernel module for the installed one without a reboot.

## Arguments

- `[host]`: the box to fix; default is this one. Use `ssh <host>` for the read-only checks.
- `hold`: only set up the package hold.
- `update`: deliberately update a held driver, then reload it.

## Steps

1. **Confirm the cause.** The two versions must differ:
   ```
   head -1 /proc/driver/nvidia/version    # loaded in the kernel
   modinfo -F version nvidia              # installed on disk
   ```
   If they match, this is not the problem; stop and look elsewhere. To see what changed the driver and
   when: `zcat -f /var/log/apt/history.log* | grep -B3 nvidia`. Usually it is unattended-upgrades or a
   manual `apt upgrade`, whatever else was blamed.
2. **Find what is using the cards.** `fuser -v /dev/nvidia*`, `lsmod | grep nvidia`,
   `systemctl --user list-units --state=running`. Note every service to stop, including telemetry that
   polls `nvidia-smi`.
3. **Check the console.** `cat /proc/fb`. If it names nvidia, or a desktop session runs on the card,
   unloading kills the display: do not continue without the user's agreement.
4. **Ask when to do it.** This interrupts every GPU service, possibly a model another session is using.
5. **Give the user the commands.** They need the user's sudo password. Fill in the services:
   ```
   systemctl --user stop <services>
   sudo modprobe -r nvidia_uvm nvidia_drm nvidia_modeset nvidia && sudo modprobe -a nvidia nvidia_uvm nvidia_drm
   cat /proc/driver/nvidia/version
   nvidia-smi
   ls -l /dev/nvidia-uvm
   systemctl --user start <services>
   ```
   The last line is also the way back if the unload fails.
6. **Verify it yourself.** Versions match, every card is listed, services are active, and a real
   request to the model server gets an answer (a busy single slot can make it wait).
7. **Hold the driver** so this only happens on purpose. `<series>` is the major version, e.g. 580:
   ```
   sudo apt-mark hold $(dpkg-query -W -f '${db:Status-Abbrev} ${binary:Package}\n' '*nvidia*<series>*' | awk '$1=="ii"{print $2}')
   ```

**`update`:** the same command with `unhold`, then upgrade, then steps 2 to 7.

## Rules

- Never suggest a reboot first. Look the host up with `oracle_search`; some boxes need babysitting to
  reboot.
- Check that the card is still supported before moving to a newer driver series. 580 is the last one
  for Pascal cards such as the P40, which also need CUDA 12.x.
- A hold also blocks driver security fixes. Say so. Remove it before a distribution upgrade.
- If the module is in use, find the holder with `sudo fuser -v /dev/nvidia*`. Do not kill processes
  you do not recognise.
- CUDA programs may keep working during a mismatch, so a running model server does not rule it out.

## Tone

Calm. Say what will go down, for how long, and how to get back.
