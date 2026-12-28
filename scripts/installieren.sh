#!/usr/bin/env bash
# Alfred aufspielen: auf einem eigenen Rechner oder einer VM mit Linux.
#   curl -fsSL https://github.com/NeoTactIQ/alfred/releases/latest/download/installieren.sh | bash
# Holt das Paket, prüft Unterschrift und Prüfsumme, legt die Zugangsdatei an, baut und startet Alfred und zeigt die Adresse.
# Noch einmal aufrufen schadet nicht: Dann bringt es ein vorhandenes Alfred auf den neuesten Stand. Daten und Zugänge bleiben.
set -euo pipefail
QUELLE="${ALFRED_QUELLE:-https://github.com/NeoTactIQ/alfred/releases/latest/download}"
ZIEL="${ALFRED_ZIEL:-$HOME/alfred}"
SCHLUESSEL='-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAMxtTdJDl9nOlH+vW4EJU9THAc2oAOE8byplx4RzrHY4=
-----END PUBLIC KEY-----'

sagen() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ende() { printf '\n%s\n' "$*" >&2; exit 1; }
# Fragen gehen an die Tastatur, auch wenn das Skript selbst aus einer Leitung kommt. Ohne Tastatur gilt „ja“
ja() { local a=""; if { : < /dev/tty; } 2>/dev/null; then read -r -p "$1 [J/n] " a < /dev/tty || true; fi; case "$a" in [nN]*) return 1;; *) return 0;; esac; }

haupt() {
  [ "$(uname -s)" = Linux ] || ende "Alfred läuft auf Linux. Für Windows und Mac nimm eine kleine VM mit Debian oder Ubuntu."
  case "$(uname -m)" in x86_64|aarch64) ;; *) ende "Dieser Prozessor ($(uname -m)) geht nicht. Alfred braucht x86_64 oder arm64." ;; esac
  for b in curl openssl tar sha256sum; do command -v "$b" >/dev/null || ende "Es fehlt das Programm $b. Unter Debian und Ubuntu: apt install $b"; done
  local platz; platz="$(df -Pk "$HOME" | awk 'NR==2 {print int($4/1048576)}')"
  [ -d "$ZIEL" ] || [ "$platz" -ge 12 ] || ende "Hier sind nur noch $platz GB frei. Alfred braucht etwa 12."
  # Die Dienste schreiben als Nutzer 1000. Das ist auf den meisten Rechnern der erste Nutzer, root geht auch
  case "$(id -u)" in 0|1000) ;; *) ende "Ruf das Skript mit sudo auf: Alfred läuft unter diesem Nutzer sonst nicht." ;; esac

  if ! command -v docker >/dev/null; then
    ja "Alfred läuft in Docker, und das fehlt hier noch. Soll ich es einrichten?" || ende "Gut. Richte Docker ein (docs.docker.com/engine/install) und ruf mich noch einmal auf."
    curl -fsSL https://get.docker.com | sh
    [ "$(id -u)" = 0 ] || { sudo usermod -aG docker "$(id -un)"; ende "Docker ist da. Melde dich einmal ab und wieder an, dann ruf mich noch einmal auf."; }
  fi
  docker info >/dev/null 2>&1 || ende "Docker ist da, aber dieser Nutzer darf es nicht benutzen. Entweder mit sudo aufrufen oder: sudo usermod -aG docker $(id -un), danach neu anmelden."
  docker compose version >/dev/null 2>&1 || ende "Es fehlt „docker compose“ (Paket docker-compose-plugin)."

  sagen "1/4  Ich hole Alfred …"
  local a; a="$(mktemp -d)"; trap "rm -rf '$a'" EXIT
  curl -fsSL "$QUELLE/aktuell.json" -o "$a/aktuell.json" && curl -fsSL "$QUELLE/aktuell.sig" -o "$a/aktuell.sig" || ende "Unter $QUELLE liegt gerade kein Paket."
  printf '%s\n' "$SCHLUESSEL" > "$a/pub"
  openssl pkeyutl -verify -pubin -inkey "$a/pub" -rawin -in "$a/aktuell.json" -sigfile "$a/aktuell.sig" >/dev/null 2>&1 || ende "Die Unterschrift stimmt nicht. Dieses Paket ist nicht von Alfred, ich höre hier auf."
  local datei summe
  datei="$(sed -n 's/.*"datei":"\([A-Za-z0-9._-]*\)".*/\1/p' "$a/aktuell.json")"; summe="$(sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p' "$a/aktuell.json")"
  curl -fsSL "$QUELLE/$datei" -o "$a/paket.tar.gz"
  echo "$summe  $a/paket.tar.gz" | sha256sum -c --quiet - || ende "Das Paket ist beschädigt angekommen. Ruf mich noch einmal auf."
  tar -xzf "$a/paket.tar.gz" -C "$a"

  sagen "2/4  Ich lege die Zugangsdatei an …"
  local k="$HOME/.config/alfred" ram; mkdir -p "$k"; touch "$k/env"; chmod 600 "$k/env"
  eintragen() { grep -q "^$1=" "$k/env" || { [ -z "$(tail -c1 "$k/env")" ] || echo >> "$k/env"; echo "$1=$2" >> "$k/env"; }; }
  zufall() { openssl rand -hex "$1"; }
  eintragen PG_PASSWORD "$(zufall 24)"
  eintragen SUCHE_SCHLUESSEL "$(zufall 32)"
  eintragen ALFRED_SCHLUESSEL "$(zufall 12)"
  eintragen ALFRED_TUER 0.0.0.0
  eintragen BRETT_TUER 0.0.0.0
  eintragen ALFRED_INTERNET an
  eintragen ALFRED_UPDATES an
  eintragen VORARBEIT an
  # Hören und Sprechen brauchen etwa 1,4 GB. Auf kleinen Rechnern bleibt es aus
  ram="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
  eintragen COMPOSE_PROFILES "$([ "$ram" -ge 3500 ] && echo internet,sprache || echo internet)"
  [ "$(id -u)" != 0 ] || chown -R 1000:1000 "$k"

  sagen "3/4  Ich baue und starte Alfred. Beim ersten Mal dauert das ein paar Minuten …"
  ALFRED_HINTERGRUND=1 "$a/alfred/scripts/aktualisieren" einsetzen "$a/alfred" "$ZIEL" || ende "Das hat nicht geklappt. Was schiefging, steht hier drüber."

  sagen "4/4  Jede Nacht eine Sicherung, und Alfred hält sich selbst aktuell …"
  "$ZIEL/scripts/alfred" sichern an || echo "Das ging nicht von selbst. Später: $ZIEL/scripts/alfred sichern an"

  sagen "Fertig. Öffne diese Adresse im Browser, auch am Handy im selben WLAN:"
  "$ZIEL/scripts/alfred" adresse
  if grep -q '^COMPOSE_PROFILES=.*sprache' "$k/env"; then echo; echo "Einrichten kannst du sofort. Hören und Sprechen lädt noch im Hintergrund nach (etwa 4 GB)."; fi
  echo; echo "Wie es weitergeht, steht in $ZIEL/ANLEITUNG.md"
}
haupt "$@"
