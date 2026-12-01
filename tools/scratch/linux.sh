set -euo pipefail
mode=$1
dir=$2
cli=$3

read_root() {
  root=$(cat "$dir/linux-root")
  [[ $root =~ ^/tmp/openchamber-sync-e2e\.[A-Za-z0-9]{8}$ ]]
  [[ -O $root && -d $root && ! -L $root ]]
}

if [[ $mode == cleanup ]]; then
  [[ ! -f $dir/linux-pid ]]
  if [[ -f $dir/linux-root ]]; then
    root=$(cat "$dir/linux-root")
    [[ $root =~ ^/tmp/openchamber-sync-e2e\.[A-Za-z0-9]{8}$ ]]
    if [[ -e $root || -L $root ]]; then
      read_root
      rm -rf --one-file-system -- "$root"
    fi
    rm -f "$dir/linux-root"
  fi
  exit 0
fi

if [[ $mode == stop ]]; then
  port=$4
  command -v ss > /dev/null
  root=
  if [[ -f $dir/linux-root ]]; then
    root=$(cat "$dir/linux-root")
    [[ $root =~ ^/tmp/openchamber-sync-e2e\.[A-Za-z0-9]{8}$ ]]
    if [[ -e $root ]]; then read_root; else root=; fi
  fi
  pid=
  if [[ -f $dir/linux-pid ]]; then
    pid=$(cat "$dir/linux-pid")
    [[ $pid =~ ^[0-9]+$ ]]
    if [[ -r /proc/$pid/cmdline ]]; then
      if [[ -n $root && -f $root/runtime/ready ]]; then
        cli=$root/runtime/node_modules/@openchamber/web/build/bin/cli.js
      fi
      if ! grep -zFxq -- "$cli" "/proc/$pid/cmdline" || ! grep -zFxq -- "$port" "/proc/$pid/cmdline"; then pid=; fi
    else
      pid=
    fi
  fi
  group_of() {
    local stat
    stat=$(< "$1/stat") || return 1
    stat=${stat##*) }
    read -r _ _ stat _ <<< "$stat"
    printf '%s' "$stat"
  }
  own_group=$(group_of "/proc/$$")
  mentions() {
    [[ -r $1 ]] || return 1
    tr '\0' '\n' 2> /dev/null < "$1" | awk -v d="$2" '
      index($0, d "/") || $0 == d || (length($0) > length(d) && substr($0, length($0) - length(d)) == "=" d) { found = 1; exit }
      END { exit !found }'
  }
  inside() {
    [[ $1 == "$2" || $1 == "$2"/* ]]
  }
  owned() {
    local proc id cwd group
    for proc in /proc/[0-9]*; do
      id=${proc#/proc/}
      group=$(group_of "$proc" 2> /dev/null) || continue
      [[ $group == "$own_group" ]] && continue
      cwd=$(readlink "$proc/cwd" 2> /dev/null) || cwd=
      if { [[ -n $root ]] && { inside "$cwd" "$root" || mentions "$proc/cmdline" "$root" || mentions "$proc/environ" "$root"; }; } ||
        inside "$cwd" "$dir" || mentions "$proc/cmdline" "$dir" || mentions "$proc/environ" "$dir"; then
        printf '%s\n' "$id"
      fi
    done
  }
  descendants() {
    local child
    for child in $(ps -o pid= --ppid "$1"); do
      descendants "$child"
      printf '%s\n' "$child"
    done
  }
  alive() {
    local each
    for each in "$@"; do
      if kill -0 "$each" 2> /dev/null; then printf '%s\n' "$each"; fi
    done
  }
  listening() {
    [[ -n $(ss -Hltn "sport = :$port") ]]
  }
  targets=()
  if [[ -n $pid ]]; then mapfile -t targets < <(printf '%s\n' "$pid"; descendants "$pid"); fi
  mapfile -t found < <(owned)
  targets+=("${found[@]}")
  if (( ${#targets[@]} > 0 )); then
    kill -TERM "${targets[@]}" 2> /dev/null || true
    for _ in 1 2 3 4 5; do
      if ! kill -0 "${targets[@]}" 2> /dev/null; then break; fi
      sleep 1
    done
  fi
  left=()
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    mapfile -t left < <(alive "${targets[@]}"; owned)
    if (( ${#left[@]} == 0 )) && ! listening; then break; fi
    if (( ${#left[@]} > 0 )); then kill -KILL "${left[@]}" 2> /dev/null || true; fi
    sleep 1
  done
  if [[ -n $root && -f $root/serve.log ]]; then cp -- "$root/serve.log" "$dir/serve.log"; fi
  if (( ${#left[@]} > 0 )) || listening; then
    printf 'scratch h did not stop: processes [%s] still run; port %s listening: %s\n' "${left[*]}" "$port" "$(listening && echo yes || echo no)" >&2
    exit 1
  fi
  rm -f "$dir/linux-pid"
  exit 0
fi

[[ $mode == start ]]
node=$4
password=$5
port=$6
umask 077
if [[ ! -f $dir/linux-root ]]; then
  mktemp -d /tmp/openchamber-sync-e2e.XXXXXXXX > "$dir/linux-root"
fi
read_root
if [[ ${7:-} ]]; then
  runtime=$root/runtime
  if [[ ! -f $runtime/ready ]]; then
    mkdir -p "$runtime"
    tar -xf "$7" -C "$runtime"
    cp -- "$node" "$runtime/node"
    chmod 700 "$runtime/node"
    cp -R -- "$dir/../extension" "$root/extension"
    touch "$runtime/ready"
  fi
  node=$runtime/node
  cli=$runtime/node_modules/@openchamber/web/build/bin/cli.js
fi
home=$root/home
mkdir -p "$home/.config" "$home/.local/share" "$home/.local/state" "$home/.cache" "$root/tmp" "$root/openchamber-data"
cd "$root"
env -i "PATH=$(dirname "$node"):/usr/local/bin:/usr/bin:/bin" "HOME=$home" USER=scratch LANG=C.UTF-8 NO_COLOR=1 \
  "XDG_CONFIG_HOME=$home/.config" "XDG_DATA_HOME=$home/.local/share" "XDG_STATE_HOME=$home/.local/state" \
  "XDG_CACHE_HOME=$home/.cache" "TMPDIR=$root/tmp" "OPENCHAMBER_DATA_DIR=$root/openchamber-data" \
  "OPENCHAMBER_UI_PASSWORD=$(cat "$password")" \
  "$node" "$cli" serve --foreground --host 127.0.0.1 --port "$port" > "$root/serve.log" 2>&1 &
pid=$!
printf '%s\n' "$pid" > "$dir/linux-pid"
wait "$pid"
