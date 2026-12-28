Chonko's can resolve local hosts like aid, tbona, and such but not like www.github.com

- /etc/resolv.conf
- /etc/systemd/resolved.conf.d/99-lbl.conf
- `strace host www.github.com` produced straced-gh.txt

Chonko seems to be setup like every other Ubuntu box but is running 24.04
