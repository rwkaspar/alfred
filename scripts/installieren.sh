#!/usr/bin/env bash
# Alfred aufspielen: auf einem eigenen Rechner oder einer VM mit Linux.
#   curl -fsSL https://github.com/rwkaspar/alfred/releases/latest/download/installieren.sh | bash
# Holt das Paket, prüft Unterschrift und Prüfsumme, legt die Zugangsdatei an, baut und startet Alfred und zeigt die Adresse.
# Noch einmal aufrufen schadet nicht: Dann bringt es ein vorhandenes Alfred auf den neuesten Stand. Daten und Zugänge bleiben.
set -euo pipefail
QUELLE="${ALFRED_QUELLE:-https://github.com/rwkaspar/alfred/releases/latest/download}"
ZIEL="${ALFRED_ZIEL:-$HOME/alfred}"
SCHLUESSEL='-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAMxtTdJDl9nOlH+vW4EJU9THAc2oAOE8byplx4RzrHY4=
-----END PUBLIC KEY-----'

# Deutsch oder Englisch: ALFRED_SPRACHE, was schon eingetragen ist, sonst die Sprache des Rechners. Ist die nicht Deutsch, fragt es nach
SPRACHE="${ALFRED_SPRACHE:-$(sed -n 's/^ALFRED_SPRACHE=//p' "$HOME/.config/alfred/env" 2>/dev/null | tail -1 || true)}"
if [ -z "$SPRACHE" ]; then
  SPRACHE=en; [[ "${LC_ALL:-${LANG:-}}" != de* ]] || SPRACHE=de
  if [ "$SPRACHE" = en ] && { : < /dev/tty; } 2>/dev/null; then
    read -r -p "English or Deutsch? [E/d] " a < /dev/tty || a=""; case "$a" in [dD]*) SPRACHE=de;; esac
  fi
fi
# Jeder Satz steht in beiden Sprachen da: t "deutsch" "english"
t() { if [ "$SPRACHE" = de ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }

sagen() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ende() { printf '\n%s\n' "$*" >&2; exit 1; }
# Fragen gehen an die Tastatur, auch wenn das Skript selbst aus einer Leitung kommt. Ohne Tastatur gilt „ja“
ja() { local a=""; if { : < /dev/tty; } 2>/dev/null; then read -r -p "$1 $(t "[J/n]" "[Y/n]") " a < /dev/tty || true; fi; case "$a" in [nN]*) return 1;; *) return 0;; esac; }

haupt() {
  [ "$(uname -s)" = Linux ] || ende "$(t "Alfred läuft auf Linux. Für Windows und Mac nimm eine kleine VM mit Debian oder Ubuntu." "Alfred runs on Linux. On Windows or a Mac, use a small VM with Debian or Ubuntu.")"
  case "$(uname -m)" in x86_64|aarch64) ;; *) ende "$(t "Dieser Prozessor ($(uname -m)) geht nicht. Alfred braucht x86_64 oder arm64." "This processor ($(uname -m)) is not supported. Alfred needs x86_64 or arm64.")" ;; esac
  for b in curl openssl tar sha256sum; do command -v "$b" >/dev/null || ende "$(t "Es fehlt das Programm $b. Unter Debian und Ubuntu: apt install $b" "The program $b is missing. On Debian and Ubuntu: apt install $b")"; done
  local platz; platz="$(df -Pk "$HOME" | awk 'NR==2 {print int($4/1048576)}')"
  [ -d "$ZIEL" ] || [ "$platz" -ge 12 ] || ende "$(t "Hier sind nur noch $platz GB frei. Alfred braucht etwa 12." "Only $platz GB are free here. Alfred needs about 12.")"
  # Die Dienste schreiben als Nutzer 1000. Das ist auf den meisten Rechnern der erste Nutzer, root geht auch
  case "$(id -u)" in 0|1000) ;; *) ende "$(t "Ruf das Skript mit sudo auf: Alfred läuft unter diesem Nutzer sonst nicht." "Run the script with sudo: Alfred does not run under this user otherwise.")" ;; esac

  if ! command -v docker >/dev/null; then
    ja "$(t "Alfred läuft in Docker, und das fehlt hier noch. Soll ich es einrichten?" "Alfred runs in Docker, which is missing here. Shall I install it?")" || ende "$(t "Gut. Richte Docker ein (docs.docker.com/engine/install) und ruf mich noch einmal auf." "All right. Install Docker (docs.docker.com/engine/install) and run me again.")"
    curl -fsSL https://get.docker.com | sh
    [ "$(id -u)" = 0 ] || { sudo usermod -aG docker "$(id -un)"; ende "$(t "Docker ist da. Melde dich einmal ab und wieder an, dann ruf mich noch einmal auf." "Docker is installed. Log out and back in once, then run me again.")"; }
  fi
  docker info >/dev/null 2>&1 || ende "$(t "Docker ist da, aber dieser Nutzer darf es nicht benutzen. Entweder mit sudo aufrufen oder: sudo usermod -aG docker $(id -un), danach neu anmelden." "Docker is installed, but this user may not use it. Run: sudo usermod -aG docker $(id -un), then log out and back in and run me again.")"
  docker compose version >/dev/null 2>&1 || ende "$(t "Es fehlt „docker compose“ (Paket docker-compose-plugin)." "\"docker compose\" is missing (package docker-compose-plugin).")"

  sagen "$(t "1/4  Ich hole Alfred …" "1/4  Fetching Alfred …")"
  local a; a="$(mktemp -d)"; trap "rm -rf '$a'" EXIT
  curl -fsSL "$QUELLE/aktuell.json" -o "$a/aktuell.json" && curl -fsSL "$QUELLE/aktuell.sig" -o "$a/aktuell.sig" || ende "$(t "Unter $QUELLE liegt gerade kein Paket." "There is no package at $QUELLE right now.")"
  printf '%s\n' "$SCHLUESSEL" > "$a/pub"
  openssl pkeyutl -verify -pubin -inkey "$a/pub" -rawin -in "$a/aktuell.json" -sigfile "$a/aktuell.sig" >/dev/null 2>&1 || ende "$(t "Die Unterschrift stimmt nicht. Dieses Paket ist nicht von Alfred, ich höre hier auf." "The signature is wrong. This package is not from Alfred, so I am stopping here.")"
  local datei summe
  datei="$(sed -n 's/.*"datei":"\([A-Za-z0-9._-]*\)".*/\1/p' "$a/aktuell.json")"; summe="$(sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p' "$a/aktuell.json")"
  curl -fsSL "$QUELLE/$datei" -o "$a/paket.tar.gz"
  echo "$summe  $a/paket.tar.gz" | sha256sum -c --quiet - || ende "$(t "Das Paket ist beschädigt angekommen. Ruf mich noch einmal auf." "The package arrived damaged. Run me again.")"
  tar -xzf "$a/paket.tar.gz" -C "$a"

  sagen "$(t "2/4  Ich lege die Zugangsdatei an …" "2/4  Creating the credentials file …")"
  local k="$HOME/.config/alfred" ram; mkdir -p "$k"; touch "$k/env"; chmod 600 "$k/env"
  eintragen() { grep -q "^$1=" "$k/env" || { [ -z "$(tail -c1 "$k/env")" ] || echo >> "$k/env"; echo "$1=$2" >> "$k/env"; }; }
  zufall() { openssl rand -hex "$1"; }
  eintragen PG_PASSWORD "$(zufall 24)"
  eintragen SUCHE_SCHLUESSEL "$(zufall 32)"
  eintragen ALFRED_SCHLUESSEL "$(zufall 12)"
  eintragen ALFRED_SPRACHE "$SPRACHE"
  eintragen ALFRED_TUER 0.0.0.0
  eintragen BRETT_TUER 0.0.0.0
  eintragen ALFRED_INTERNET an
  eintragen ALFRED_UPDATES an
  eintragen VORARBEIT an
  # Hören und Sprechen brauchen etwa 1,4 GB. Auf kleinen Rechnern bleibt es aus
  ram="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
  eintragen COMPOSE_PROFILES "$([ "$ram" -ge 3500 ] && echo internet,sprache || echo internet)"
  [ "$(id -u)" != 0 ] || chown -R 1000:1000 "$k"

  sagen "$(t "3/4  Ich baue und starte Alfred. Beim ersten Mal dauert das ein paar Minuten …" "3/4  Building and starting Alfred. The first time this takes a few minutes …")"
  ALFRED_HINTERGRUND=1 "$a/alfred/scripts/aktualisieren" einsetzen "$a/alfred" "$ZIEL" || ende "$(t "Das hat nicht geklappt. Was schiefging, steht hier drüber." "That did not work. What went wrong is shown above.")"

  sagen "$(t "4/4  Jede Nacht eine Sicherung, und Alfred hält sich selbst aktuell …" "4/4  A backup every night, and Alfred keeps himself up to date …")"
  "$ZIEL/scripts/alfred" sichern an || echo "$(t "Das ging nicht von selbst. Später: $ZIEL/scripts/alfred sichern an" "That did not work by itself. Later: $ZIEL/scripts/alfred sichern an")"

  sagen "$(t "Fertig. Öffne diese Adresse im Browser, auch am Handy im selben WLAN:" "Done. Open this address in your browser, or on your phone in the same Wi-Fi:")"
  "$ZIEL/scripts/alfred" adresse
  if grep -q '^COMPOSE_PROFILES=.*sprache' "$k/env"; then echo; echo "$(t "Einrichten kannst du sofort. Hören und Sprechen lädt noch im Hintergrund nach (etwa 4 GB)." "You can start setting him up right away. Hearing and speaking are still being downloaded in the background (about 4 GB).")"; fi
  echo; t "Wie es weitergeht, steht in $ZIEL/ANLEITUNG.md" "What to do next is described in $ZIEL/GUIDE.md"; echo
}
haupt "$@"
