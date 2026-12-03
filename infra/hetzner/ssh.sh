# Sourced by the deploy scripts. SSH as root with the derived deploy key. Host keys are pinned per
# run only (the runner starts clean), which is enough for a test network.
SSH_OPTS=(-i "${DEPLOY_KEY:?}" -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="${RUNNER_TEMP:-/tmp}/known_hosts"
          -o ConnectTimeout=10 -o ServerAliveInterval=30 -o BatchMode=yes)
remote() { local ip=$1; shift; ssh -n "${SSH_OPTS[@]}" "root@$ip" "$@"; }  # -n: never read the caller's stdin
wait_ssh() {
  for _ in $(seq 60); do remote "$1" true 2>/dev/null && return 0; sleep 5; done
  echo "::error::no SSH to $1"; return 1
}
