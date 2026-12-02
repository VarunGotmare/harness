#!/usr/bin/env bash
# Deletes every .deb that is not exactly the file apt's signed index names: same package, version,
# architecture and SHA256. apt then downloads it again. With "installed", also deletes packages
# that are not installed, so old ones don't pile up in the cache.
set -euo pipefail
dir="$1"
mode="${2:-}"

# "<file name apt uses> <sha256>" for each package in the index. Ubuntu names a build for newer
# processors by its variant, such as amd64v3.
index="$(mktemp)"
trap 'rm -f "$index"' EXIT
apt-cache dumpavail | awk '
  function flush() {
    if (package != "" && sha != "") {
      gsub(/:/, "%3a", version)
      print package "_" version "_" (variant == "" ? arch : variant) ".deb " sha
    }
    package = version = arch = variant = sha = ""
  }
  /^$/ { flush() }
  /^Package: / { package = $2 }
  /^Version: / { version = $2 }
  /^Architecture: / { arch = $2 }
  /^Architecture-Variant: / { variant = $2 }
  /^SHA256: / { sha = $2 }
  END { flush() }
' > "$index"

kept=0
dropped=0
shopt -s nullglob
for deb in "$dir"/*.deb; do
  name="${deb##*/}"
  keep=true
  if [[ -L "$deb" || ! -f "$deb" ]]; then
    keep=false
  else
    sha="$(sha256sum < "$deb" | cut -d' ' -f1)"
    grep -Fxq -- "$name $sha" "$index" || keep=false
  fi
  if [[ "$keep" == true && "$mode" == installed ]]; then
    package="${name%%_*}"
    version="${name#*_}"
    version="${version%_*}"
    status="$(dpkg-query -W -f '${db:Status-Status} ${Version}\n' "$package" 2> /dev/null || true)"
    grep -Fxq -- "installed ${version//%3a/:}" <<< "$status" || keep=false
  fi
  if [[ "$keep" == true ]]; then
    kept=$((kept + 1))
  else
    echo "Dropped $name"
    sudo rm -rf -- "$deb"
    dropped=$((dropped + 1))
  fi
done
echo "Kept $kept cached packages, dropped $dropped."
