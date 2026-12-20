#!/usr/bin/env bash
set -euo pipefail
umask 077
root="$HOME/tutorly"
cd "$root"
exec 9>"$root/deploy.lock"
flock -n 9 || { echo 'Deployment in progress' >&2; exit 1; }
[[ $1 =~ ^[0-9]+\.[0-9]+\.[0-9]+(-beta\.[0-9]+)?$ ]]
[[ -f server.env && -L current && -d releases && -f release-public.pem ]]
[[ $(stat -c %a server.env) == 600 ]]
bundle=$(mktemp -d "$root/incoming.XXXXXXXX")
# The three input files are sent by the approved workflow over SSH.
tar -xf - -C "$bundle" --no-same-owner SHA256SUMS SHA256SUMS.sig "tutorly-server-$1.tar.gz"
(
  cd "$bundle"
  openssl pkeyutl -verify -pubin -inkey "$root/release-public.pem" -rawin -in SHA256SUMS -sigfile SHA256SUMS.sig
  grep -F "  tutorly-server-$1.tar.gz" SHA256SUMS | sha256sum --check --strict -
)
next=$(mktemp -d "$root/releases/$1.XXXXXXXX")
tar -xzf "$bundle/tutorly-server-$1.tar.gz" -C "$next" --no-same-owner
cd "$next"
[[ $(cat VERSION) == "$1" ]]
npm ci --omit=dev --ignore-scripts --no-audit
port=$(/usr/bin/node --env-file="$root/server.env" preflight.js)
[[ $port =~ ^[0-9]+$ ]]
/usr/bin/node "$root/transaction.js" "$root" "$next" "$port"
