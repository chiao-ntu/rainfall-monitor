#!/usr/bin/env bash
# 把一臺雲端主機（Ubuntu 24.04，ARM 或 x86 都可以）設成 FORMOSA 的執行主機。在主機上執行一次：
#   curl 或貼上這個檔案後：  sudo bash host.sh https://github.com/帳號/儲存庫
# 會做四件事：
#   1. 裝需要的軟體；每天自動裝安全更新，需要重新開機的（核心）在清晨 4:40 自動重開
#   2. 建一個沒有管理權限的帳號 formosa，排程都用它跑
#   3. 裝三個 GitHub 執行器（每 10 分鐘的雷達、主排程、每小時的資料可以同時跑），開機自動啟動。執行器只會主動連出去，不必開任何對外的埠
#   4. 每天把儲存庫完整複製一份到這臺主機，包含被覆寫、被刪掉的版本：GitHub 帳號出事時，資料還在
# 沒有動防火牆：甲骨文的 Ubuntu 預設只開 SSH，用 ufw 改反而可能開不了機（甲骨文文件的提醒）
set -euo pipefail

say(){ printf '\n\033[1;36m%s\033[0m\n' "$*"; }
URL=${1:-}; N=${2:-3}; U=formosa; H=/opt/formosa; BK=/var/backups/formosa
[[ $URL =~ ^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo '用法：sudo bash host.sh https://github.com/帳號/儲存庫'; exit 2; }
[[ $EUID -eq 0 ]] || { echo '前面要加 sudo'; exit 2; }

setup(){
  say '1／4　安裝軟體與安全更新'
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q; apt-get install -yq git curl jq tar unattended-upgrades nodejs npm openssh-client
  timedatectl set-timezone Asia/Taipei || true
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
  #  核心的修補要重新開機才生效；執行器會跟著開機自動啟動，漏掉的那一輪下一輪補上
  printf 'Unattended-Upgrade::Automatic-Reboot "true";\nUnattended-Upgrade::Automatic-Reboot-Time "04:40";\n' > /etc/apt/apt.conf.d/52formosa-reboot
  #  只准用金鑰登入，不准密碼、不准直接用 root
  printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\nX11Forwarding no\n' > /etc/ssh/sshd_config.d/10-formosa.conf
  if sshd -t; then systemctl reload ssh || true; else rm -f /etc/ssh/sshd_config.d/10-formosa.conf; fi
  id $U >/dev/null 2>&1 || useradd -m -s /bin/bash $U
  install -d -o $U -g $U $H $BK
  #  沒有 swap 的主機，建路網那一步記憶體可能不夠
  if [[ ! -f /swapfile ]]; then fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi
  #  查 NCDR 測站資料要用瀏覽器；ARM 沒有 Chrome，用 Playwright 提供的 Chromium
  ( cd /tmp && npx --yes playwright@1.57.0 install-deps chromium && sudo -u $U -H bash -c 'cd ~ && npx --yes playwright@1.57.0 install chromium' ) || echo '瀏覽器沒有裝成，只影響 NCDR 測站資料，其他照常'
}

runner(){
  say '2／4　安裝 GitHub 執行器'
  local arch rel ver sha file; case $(uname -m) in aarch64) arch=arm64;; x86_64) arch=x64;; *) echo "不支援 $(uname -m)"; exit 1;; esac
  rel=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest); ver=$(jq -r .tag_name <<<"$rel" | sed 's/^v//'); file=actions-runner-linux-$arch-$ver.tar.gz
  sha=$(jq -r .body <<<"$rel" | sed -n "s/.*<!-- BEGIN SHA linux-$arch -->\([0-9a-f]\{64\}\)<!-- END SHA linux-$arch -->.*/\1/p" | head -1)
  curl -fsSL -o "/tmp/$file" "https://github.com/actions/runner/releases/download/v$ver/$file"
  #  核對官方公布的雜湊值，不符就停
  [[ -n $sha ]] && echo "$sha  /tmp/$file" | sha256sum -c - || { echo '執行器的檔案和官方公布的不符，停止'; exit 1; }
  echo '到 GitHub 儲存庫 → Settings → Actions → Runners → New self-hosted runner，找到 ./config.sh 那一行 --token 後面那一串。'
  local tok; read -rsp '貼在這裡（畫面不會顯示），按 Enter：' tok; echo; [[ $tok =~ ^[A-Z0-9]{20,}$ ]] || { echo '格式不對，重新執行一次'; exit 1; }
  local exe; exe=$(ls -d /home/$U/.cache/ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | tail -1 || true)
  for i in $(seq 1 "$N"); do
    local d=$H/r$i; if [[ -f $d/.runner ]]; then echo "執行器 $i 已經有了，略過"; continue; fi
    install -d -o $U -g $U "$d"; tar xzf "/tmp/$file" -C "$d"; chown -R $U:$U "$d"; [[ $i -gt 1 ]] || "$d/bin/installdependencies.sh" >/dev/null
    printf 'LANG=C.UTF-8\n%s' "${exe:+PUPPETEER_EXECUTABLE_PATH=$exe
}" > "$d/.env"
    ( cd "$d" && sudo -u $U ./config.sh --unattended --replace --url "$URL" --token "$tok" --name "$(hostname)-$i" --labels formosa && ./svc.sh install $U && ./svc.sh start )
  done; rm -f "/tmp/$file"
}

backup(){
  say '3／4　每天備份'
  local k=/home/$U/.ssh/formosa_backup; install -d -m 700 -o $U -g $U /home/$U/.ssh
  [[ -f $k ]] || sudo -u $U ssh-keygen -q -t ed25519 -N '' -C formosa-backup -f $k
  cat > /etc/cron.daily/formosa-backup <<EOF
#!/bin/bash
# 只增加不刪除：被強制覆寫或刪掉的版本仍然找得回來
exec sudo -u $U env GIT_SSH_COMMAND='ssh -i $k -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new' bash -c '
set -e; cd $BK
[ -d core.git ] || { git init -q --bare core.git; git -C core.git remote add origin git@github.com:${URL#https://github.com/}.git; git -C core.git config core.logAllRefUpdates always; git -C core.git config gc.reflogExpire never; git -C core.git config gc.reflogExpireUnreachable never; }
git -C core.git fetch -q origin "+refs/heads/*:refs/heads/*"
date "+%F %T" > last.txt' >> $BK/log.txt 2>&1
EOF
  chmod 755 /etc/cron.daily/formosa-backup
  echo "到 GitHub 儲存庫 → Settings → Deploy keys → Add deploy key，貼上下面這一行。Allow write access 不要勾（只能讀）："; echo; cat $k.pub; echo
}

check(){
  say '4／4　完成'
  for i in $(seq 1 "$N"); do [[ $(cd "$H/r$i" && ./svc.sh status 2>&1 || true) == *'active (running)'* ]] && echo "執行器 $i：運作中" || echo "執行器 $i：沒有啟動，把這個畫面截圖留著"; done
  echo "備份放在 $BK/core.git，加好 Deploy key 之後可以先跑一次：sudo /etc/cron.daily/formosa-backup && cat $BK/last.txt"
}

[[ ${FORMOSA_TEST:-} ]] || { setup; runner; backup; check; }
