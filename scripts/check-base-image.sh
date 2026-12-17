#!/usr/bin/env bash
# Does the Dockerfile's base image have Debian's security fixes yet? Until it does, .trivyignore accepts those CVEs
# (libpam, libzstd1, zlib1g, libmount1, libc-bin, login, passwd) for a while; once the base image has all of them, those lines can go.
#
#   scripts/check-base-image.sh [image]
#
# Exit codes: 0 the image has every fix, 1 not yet, 2 the check could not run, 3 the .trivyignore entries are gone (nothing to watch).
# The workflow .github/workflows/base-image-watch.yml runs it daily. To watch another package add a line to `fixes`.
set -uo pipefail
cd "$(dirname "$0")/.."

# package and the first Debian version that has the fix (a version may contain a colon: split at the first space)
fixes=(
  "libpam0g 1.5.2-6+deb12u3"           # CVE-2025-6020
  "libzstd1 1.5.4+dfsg2-5+deb12u1"     # CVE-2026-124851
  "zlib1g 1:1.2.13.dfsg-1+deb12u1"     # CVE-2026-85091
  "libmount1 2.38.1-5+deb12u4"         # CVE-2026-53613 (util-linux: also bsdutils)
  "libc-bin 2.36-9+deb12u15"           # CVE-2026-136270 (glibc: also libc6)
  "login 1:4.13.1+dfsg1-0+deb12u1"     # CVE-2026-150246 (shadow-utils: also passwd)
  "passwd 1:4.13.1+dfsg1-0+deb12u1"    # CVE-2026-150246
)

dockerfile="${DOCKERFILE:-Dockerfile}"
if ! grep -q "CVE-2025-6020" "${TRIVYIGNORE:-.trivyignore}" 2>/dev/null; then
  echo "The base image CVEs are no longer in .trivyignore: nothing to watch"
  exit 3
fi
image="${1:-$(grep -E '^FROM node:' "$dockerfile" | tail -1 | awk '{print $2}')}"
if [ -z "$image" ]; then
  echo "Could not find the runtime base image in $dockerfile" >&2
  exit 2
fi

docker pull -q "$image" >/dev/null || { echo "Could not pull $image" >&2; exit 2; }
behind=0
for entry in "${fixes[@]}"; do
  pkg="${entry%% *}"
  fixed="${entry#* }"
  have="$(docker run --rm --entrypoint dpkg-query "$image" -W -f='${Version}' "$pkg")" \
    || { echo "Could not read the $pkg version in $image" >&2; exit 2; }
  # dpkg itself compares Debian versions (a plain string comparison gets deb12u10 wrong)
  if docker run --rm --entrypoint dpkg "$image" --compare-versions "$have" ge "$fixed"; then
    echo "$image has $pkg $have (fixed in $fixed)"
  else
    echo "$image still has $pkg $have (fixed in $fixed)"
    behind=1
  fi
done
if [ "$behind" -eq 0 ]; then
  echo "The base image has every fix: the .trivyignore entries can go"
  exit 0
fi
exit 1
