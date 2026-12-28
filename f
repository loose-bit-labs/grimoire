 1282  for h in meinherz superack chonko ; do (ssh ${h} 'cd ~/src/me/grimoire && git pull ; ./deploy/setup-client.sh   ; systemctl --user restart grim-rig-serve --no-pager ; curl -s localhost:18081/status | head '); done
 1283  for h in meinherz superack chonko ; do (ssh ${h} 'cd ~/src/me/grimoire && git pull ; ./deploy/setup-client.sh   ; systemctl --user restart grim-rig-serve --no-pager ; curl -s localhost:18081/status | head '); done 
 1284  cd ~/src/me/grimoire && git pull ; ./deploy/setup-client.sh   ; systemctl --user restart grim-rig-serve --no-pager ; curl -s localhost:18081/status
 1285  history | tail -4 > f
