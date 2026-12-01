import { execFile as execFileCallback, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const scratch = join(repo, 'tools', 'scratch');
const TIMEOUT = 90_000;
const windows = process.platform === 'win32';
const bash = windows ? ['wsl.exe', ['-d', 'Ubuntu', '-e', 'bash']] : ['bash', []];
const failures = [];

const check = (label, actual, expected) => {
  const ok = actual === expected;
  console.log(`${ok ? 'pass' : 'FAIL'} ${label}: ${actual}${ok ? '' : ` (expected ${expected})`}`);
  if (!ok) failures.push(label);
};

const bashWithInput = (script, args) => new Promise((resolve, reject) => {
  const child = spawn(bash[0], [...bash[1], '-s', '--', ...args], { windowsHide: true });
  let out = '';
  let err = '';
  const timer = setTimeout(() => {
    child.kill();
    reject(new Error(`bash probe timed out after ${TIMEOUT} ms`));
  }, TIMEOUT);
  child.stdout.on('data', (chunk) => { out += chunk; });
  child.stderr.on('data', (chunk) => { err += chunk; });
  child.on('close', (code) => {
    clearTimeout(timer);
    if (code === 0) resolve(out.trim());
    else reject(new Error(`bash probe exited ${code}: ${err.trim()}`));
  });
  child.stdin.end(script);
});

const LINUX_SETUP = `
set -euo pipefail
root=$(mktemp -d /tmp/openchamber-sync-e2e.XXXXXXXX)
dir=$(mktemp -d)
port=$(python3 -c "import socket; s = socket.socket(); s.bind(('127.0.0.1', 0)); print(s.getsockname()[1])")
printf '%s %s %s\\n' "$root" "$dir" "$port"
`;

const LINUX_PROBE = `
set -euo pipefail
script=$1
root=$2
dir=$3
port=$4
printf '%s\\n' "$root" > "$dir/linux-root"
cli=$root/fake-cli.py
cat > "$cli" << 'EOF'
import signal, socket, subprocess, sys, time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
stubborn = 'import signal, time\\nsignal.signal(signal.SIGTERM, signal.SIG_IGN)\\nwhile True: time.sleep(1)'
subprocess.Popen([sys.executable, '-c', stubborn])
subprocess.Popen(['setsid', sys.executable, '-c', stubborn], start_new_session=True)
server = socket.socket()
server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
server.bind(('127.0.0.1', int(sys.argv[1])))
server.listen()
while True: time.sleep(1)
EOF
cat > "$root/listener.py" << 'EOF'
import socket, sys, time
server = socket.socket()
server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
server.bind(('127.0.0.1', int(sys.argv[1])))
server.listen()
while True: time.sleep(1)
EOF
cp "$root/listener.py" /tmp/openchamber-sync-probe-listener.py
listening() { [[ -n $(ss -Hltn "sport = :$port") ]] && echo yes || echo no; }
remaining() {
  local count=0 proc
  for proc in /proc/[0-9]*; do
    if [[ $(readlink "$proc/cwd" 2> /dev/null) == "$root"* ]] || tr '\\0' '\\n' 2> /dev/null < "$proc/environ" | grep -qF -- "$root"; then count=$((count + 1)); fi
  done
  echo "$count"
}
stop() {
  set +e
  bash "$script" stop "$dir" "$cli" "$port" 2> /dev/null
  echo "$?"
  set -e
}

(cd "$root" && setsid bash -c 'python3 "$1" "$2" > /dev/null 2>&1 & printf "%s\\n" "$!" > "$3/linux-pid"; wait' _ "$cli" "$port" "$dir" &)
for _ in $(seq 100); do
  if [[ -f $dir/linux-pid && $(listening) == yes ]]; then break; fi
  sleep 0.1
done
sleep 0.5
code=$(stop)
echo "tree exit=$code left=$(remaining) listening=$(listening) pidfile=$([[ -f $dir/linux-pid ]] && echo yes || echo no)"

(cd / && setsid env "HOME=$root/home" python3 -c 'import time
while True: time.sleep(1)' > /dev/null 2>&1 &)
sleep 0.5
before=$(remaining)
code=$(stop)
echo "environ exit=$code before=$before left=$(remaining)"

(cd / && setsid python3 /tmp/openchamber-sync-probe-listener.py "$port" > /dev/null 2>&1 &)
for _ in $(seq 50); do
  if [[ $(listening) == yes ]]; then break; fi
  sleep 0.1
done
code=$(stop)
echo "foreign exit=$code listening=$(listening)"
`;

const LINUX_CLEANUP = `
root=$1
dir=$2
group_of() {
  local stat
  stat=$(< "$1/stat") || return 1
  stat=\${stat##*) }
  read -r _ _ stat _ <<< "$stat"
  printf '%s' "$stat"
}
own=$(group_of "/proc/$$")
for proc in /proc/[0-9]*; do
  group=$(group_of "$proc" 2> /dev/null) || continue
  [[ $group == "$own" ]] && continue
  if [[ $(readlink "$proc/cwd" 2> /dev/null) == "$root"* ]] || tr '\\0' '\\n' 2> /dev/null < "$proc/environ" | grep -qF -e "$root" -e "$dir" || tr '\\0' '\\n' 2> /dev/null < "$proc/cmdline" | grep -qF -e "$root" -e openchamber-sync-probe-listener; then
    kill -KILL "\${proc#/proc/}" 2> /dev/null || true
  fi
done
rm -rf -- "$root" "$dir" /tmp/openchamber-sync-probe-listener.py
`;

async function linuxProbe() {
  const [root, dir, port] = (await bashWithInput(LINUX_SETUP, [])).split(' ');
  try {
    const script = windows
      ? (await execFile('wsl.exe', ['-d', 'Ubuntu', '-e', 'wslpath', '-a', '-u', join(scratch, 'linux.sh')], { timeout: TIMEOUT, windowsHide: true })).stdout.trim()
      : join(scratch, 'linux.sh');
    const lines = (await bashWithInput(LINUX_PROBE, [script, root, dir, port])).split('\n');
    check('linux: pid file, stubborn child, orphan, listener', lines[0], 'tree exit=0 left=0 listening=no pidfile=no');
    check('linux: no pid file, a process that names the root in its environment', lines[1], 'environ exit=0 before=1 left=0');
    check('linux: a listener outside the instance', lines[2], 'foreign exit=1 listening=yes');
  } finally {
    await bashWithInput(LINUX_CLEANUP, [root, dir]).catch((error) => failures.push(`linux cleanup: ${error.message}`));
  }
}

const freePort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

const listeners = async (port) => (await execFile('pwsh', ['-NoProfile', '-Command', `@(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue).Count`], { timeout: TIMEOUT, windowsHide: true })).stdout.trim();
const aliveCount = async (pids) => (await execFile('pwsh', ['-NoProfile', '-Command', `@(${pids.join(',')} | ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }).Count`], { timeout: TIMEOUT, windowsHide: true })).stdout.trim();

const FAKE_ROOT = `
const { spawn } = require('node:child_process');
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
if (process.argv.includes('--child')) {
  require('node:net').createServer().listen(port, '127.0.0.1');
} else if (!process.argv.includes('--no-child')) {
  spawn(process.execPath, [__filename, '--child', '--port', String(port)], { stdio: 'ignore' });
}
setInterval(() => {}, 1000);
`;

async function windowsProbe() {
  const run = `run-${randomBytes(4).toString('hex')}`;
  const runDir = join(repo, 'spike', 'scratch-e2e', run);
  const dir = join(runDir, 'p');
  const fake = join(runDir, 'fake-root.cjs');
  const cli = join(repo, 'node_modules', '@openchamber', 'web', 'build', 'bin', 'cli.js');
  const port = await freePort();
  const env = { ...process.env, SYNC_SCRATCH_RUN: run, SYNC_SCRATCH_PROBE_PORT: String(port) };
  const spawned = [];
  const start = (args) => {
    const child = spawn(process.execPath, args, { stdio: 'ignore', windowsHide: true });
    spawned.push(child.pid);
    return child.pid;
  };
  const stop = async () => {
    try {
      const { stdout } = await execFile('pwsh', ['-NoProfile', '-File', join(scratch, 'stop.ps1'), '-Name', 'p'], { env, timeout: TIMEOUT, windowsHide: true });
      return stdout.includes('Scratch p stopped and checked.') ? 'checked' : 'unconfirmed';
    } catch {
      return 'failed';
    }
  };
  const waitFor = async (test) => {
    for (let round = 0; round < 50 && !(await test()); round += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  };
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(fake, FAKE_ROOT);
    const root = start([fake, cli, '--port', String(port)]);
    const stray = start(['-e', 'setInterval(() => {}, 1000)', join(dir, 'home')]);
    await waitFor(async () => (await listeners(port)) === '1');
    await writeFile(join(dir, 'pid'), String(root));
    const tree = await stop();
    check('windows: pid file, listening child, stray process naming the scratch folder', `${tree} alive=${await aliveCount([root, stray])} listeners=${await listeners(port)}`, 'checked alive=0 listeners=0');

    start([fake, '--child', '--port', String(port)]);
    await waitFor(async () => (await listeners(port)) === '1');
    check('windows: a listener outside the instance', `${await stop()} listeners=${await listeners(port)}`, 'failed listeners=1');
  } finally {
    for (const pid of spawned) await execFile('taskkill.exe', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }).catch(() => {});
    await rm(runDir, { recursive: true, force: true }).catch((error) => failures.push(`windows cleanup: ${error.message}`));
  }
}

try {
  await linuxProbe();
  if (windows) await windowsProbe();
} catch (error) {
  failures.push(error.message);
  console.log(`FAIL ${error.message}`);
}
if (failures.length) {
  console.log(`${failures.length} failed: ${failures.join('; ')}`);
  process.exitCode = 1;
} else {
  console.log('all stop probes passed');
}
