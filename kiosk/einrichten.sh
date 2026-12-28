#!/usr/bin/env bash
# Alfreds Fokusbrett als Dauer-Anzeige auf einem Raspberry Pi mit Touch-Display.
#
# Gedacht für: Raspberry Pi 4 oder 5, Raspberry Pi OS (64-bit) MIT Desktop, Stand Dezember 2026 (Debian 13 „Trixie“).
# Auf dem Raspberry als der normale Benutzer aufrufen, nicht als root:
#
#   bash einrichten.sh 'http://192.168.178.20:3099/fokus?schluessel=…'   # die Adresse aus: scripts/alfred brett
#   bash einrichten.sh http://100.64.0.10:3098                         # wenn der Raspberry im Tailnet ist
#   bash einrichten.sh --weg                                              # alles wieder ausbauen
#
#   Die Angabe ist Alfreds Adresse. Im Heimnetz ist das die Brett-Tür (Port 3099) mit Schlüssel. Auf Alfreds Rechner
#   zeigt „scripts/alfred brett“ die ganze Adresse. Die Anführungszeichen drumherum nicht vergessen.
#
# Was danach passiert: Der Raspberry meldet sich nach dem Einschalten selbst an und zeigt das Brett im Vollbild.
# Wann das Display an ist, stellst du in Alfred ein (Einrichtungsseite, Karte „Display“), nicht hier.
# Außerhalb dieser Zeiten wird die Seite nach ein paar Minuten ohne Berührung schwarz, kurz darauf geht das Licht
# des Displays aus. Ein Tipp weckt beides. Dieser erste Tipp hakt nichts ab (das regelt die Seite selbst).
# Der Raspberry selbst läuft durch: Nur so kann er auf den Tipp reagieren und morgens von selbst angehen.
#
# Geprüft am 08.12.2026 auf einem Raspberry Pi 4 (8 GB) mit ANMITE 14" Touch-Display, Raspberry Pi OS Trixie, labwc 0.20.
set -euo pipefail

ORDNER="$HOME/.config/alfred-kiosk"
AUTOSTART="$HOME/.config/labwc/autostart"
RICHTLINIE="/etc/chromium/policies/managed/alfred-kiosk.json"
ANFANG="# >>> alfred-kiosk (von kiosk/einrichten.sh gesetzt)"
ENDE="# <<< alfred-kiosk"

# Deutsch oder Englisch: erst nach der Sprache des Rechners, sobald Alfred antwortet nach der, in der das Brett steht
SPRACHE="${ALFRED_SPRACHE:-${LC_ALL:-${LANG:-de}}}"
t() { case "$SPRACHE" in de*) printf '%s' "$1" ;; *) printf '%s' "$2" ;; esac; }
sag() { printf '\n== %s\n' "$*"; }
ende() { printf '\n%s: %s\n' "$(t "So geht es nicht" "This does not work")" "$*" >&2; exit 1; }

block_raus() {
  [ -f "$AUTOSTART" ] || return 0
  sed -i "/^${ANFANG//\//\\/}\$/,/^${ENDE}\$/d" "$AUTOSTART"
}

[ "$(id -u)" -ne 0 ] || ende "$(t "Bitte als normaler Benutzer aufrufen, nicht mit sudo. Das Skript fragt selbst nach dem Passwort." "Please run this as a normal user, not with sudo. The script asks for the password itself.")"

# ── Ausbauen ────────────────────────────────────────────────────────────────
if [ "${1:-}" = "--weg" ]; then
  block_raus
  rm -rf "$ORDNER"
  sudo rm -f "$RICHTLINIE"
  echo "$(t "Ausgebaut. Nach dem nächsten Neustart zeigt der Raspberry wieder den normalen Desktop." "Removed. After the next restart, the Raspberry Pi shows the normal desktop again.")"
  echo "$(t "Die automatische Anmeldung bleibt an. Ausschalten: sudo raspi-config → System Options → Boot / Auto Login." "Automatic login stays on. To switch it off: sudo raspi-config → System Options → Boot / Auto Login.")"
  exit 0
fi

# ── Angaben prüfen ──────────────────────────────────────────────────────────
ADRESSE="${1:-}"
SCHLUESSEL=""
if [[ "$ADRESSE" =~ ^(https?://[A-Za-z0-9.-]+(:[0-9]+)?)(/fokus)?/?(\?schluessel=([A-Za-z0-9_-]+))?$ ]]; then
  ADRESSE="${BASH_REMATCH[1]}"; SCHLUESSEL="${BASH_REMATCH[5]}"
else
  ende "$(t "Als erste Angabe fehlt Alfreds Adresse. Auf Alfreds Rechner zeigt sie dir: scripts/alfred brett" "The first argument has to be Alfred's address. On Alfred's computer, this shows it: scripts/alfred brett")"
fi

sag "$(t "Ist Alfred von hier aus erreichbar?" "Can Alfred be reached from here?")"
if ! curl -fsS -o /dev/null --max-time 8 "$ADRESSE/gesund"; then
  case "$SPRACHE" in de*) ;; *) cat >&2 <<TEXT

Alfred does not answer at $ADRESSE from this Raspberry Pi. There are two ways:

  1. In your home network, through the board's own door (port 3099, only the board, only with the key).
     On Alfred's computer, set BRETT_TUER=0.0.0.0 in ~/.config/alfred/env, then run scripts/dc up -d worker.
     After that, this shows the address with the key: scripts/alfred brett

  2. Through Tailscale (then Alfred's main door on port 3098 works too):
     curl -fsSL https://tailscale.com/install.sh | sh
     sudo tailscale up

Then run this script again.
TEXT
  exit 1 ;; esac
  cat >&2 <<TEXT

Unter $ADRESSE antwortet Alfred von diesem Raspberry aus nicht. Es gibt zwei Wege:

  1. Im Heimnetz über die Brett-Tür (Port 3099, nur das Brett, nur mit Schlüssel).
     Auf Alfreds Rechner in ~/.config/alfred/env die Zeile BRETT_TUER=0.0.0.0 setzen, dann scripts/dc up -d worker.
     Die Adresse mit Schlüssel zeigt danach: scripts/alfred brett

  2. Über Tailscale (dann geht auch Alfreds große Tür, Port 3098):
     curl -fsSL https://tailscale.com/install.sh | sh
     sudo tailscale up

Danach dieses Skript noch einmal aufrufen.
TEXT
  exit 1
fi
SEITE_PRUEFEN="$ADRESSE/fokus"
[ -z "$SCHLUESSEL" ] || SEITE_PRUEFEN="$SEITE_PRUEFEN?schluessel=$SCHLUESSEL"
SEITE="$(curl -fsSL --max-time 8 -c /dev/null "$SEITE_PRUEFEN")" \
  || ende "$(t "Alfred antwortet, zeigt das Brett aber nicht. Stimmt der Schlüssel in der Adresse? Die ganze Adresse zeigt: scripts/alfred brett" "Alfred answers but does not show the board. Is the key in the address right? This shows the whole address: scripts/alfred brett")"
case "$SEITE" in *'<html lang="en"'*) SPRACHE=en ;; *'<html lang="de"'*) SPRACHE=de ;; esac
echo "$(t Ja Yes)."

# ── Programme ───────────────────────────────────────────────────────────────
sag "$(t "Programme holen (Browser und die Helfer für das Display)" "Fetching programs (browser and the helpers for the display)")"
sudo apt-get update
sudo apt-get install -y chromium swayidle wlopm curl

# ── Anmelden ohne Passwort, Desktop mit labwc ───────────────────────────────
if command -v raspi-config >/dev/null; then
  sag "$(t "Automatisch anmelden und in den Desktop starten" "Log in automatically and start into the desktop")"
  sudo raspi-config nonint do_boot_behaviour B4
  sudo raspi-config nonint do_wayland W2 || echo "$(t "(Hinweis: labwc ließ sich nicht umstellen. Auf aktuellem Raspberry Pi OS ist es schon die Vorgabe.)" "(Note: labwc could not be switched. On a current Raspberry Pi OS it is the default anyway.)")"
  # Bildschirmtastatur aus: Auf dem Brett wird nur getippt, nie geschrieben
  sudo raspi-config nonint do_squeekboard S3 || true
  # die eigene Bildschirmschonung von Raspberry Pi OS aus, sonst schalten zwei Stellen das Display
  sudo raspi-config nonint do_blanking 1 || true
else
  echo; echo "$(t "(Kein raspi-config gefunden, das ist also kein Raspberry Pi OS. Sorg bitte selbst dafür, dass sich der Rechner automatisch anmeldet und eine labwc-Sitzung startet. Der Rest unten gilt genauso.)" "(No raspi-config found, so this is not Raspberry Pi OS. Please make sure yourself that the computer logs in automatically and starts a labwc session. Everything below applies all the same.)")"
fi

# ── Browser: keine Übersetzen-Leiste ────────────────────────────────────────
sag "$(t "Browser einstellen" "Setting up the browser")"
sudo mkdir -p "$(dirname "$RICHTLINIE")"
printf '{ "TranslateEnabled": false }\n' | sudo tee "$RICHTLINIE" >/dev/null

# ── Die eigenen Dateien ─────────────────────────────────────────────────────
sag "$(t "Brett und Display-Wächter ablegen" "Installing the board and the display watcher")"
mkdir -p "$ORDNER" "$(dirname "$AUTOSTART")"

( umask 077; cat > "$ORDNER/einstellungen" <<TEXT
# von kiosk/einrichten.sh. Ändern: das Skript noch einmal mit neuen Angaben aufrufen.
ADRESSE='$ADRESSE'
SCHLUESSEL='$SCHLUESSEL'
TEXT
)
chmod 600 "$ORDNER/einstellungen"

cat > "$ORDNER/brett.sh" <<'SKRIPT'
#!/usr/bin/env bash
# Zeigt Alfreds Fokusbrett im Vollbild. Wartet, bis Alfred antwortet, und startet den Browser neu, falls er endet.
. "$HOME/.config/alfred-kiosk/einstellungen"
SEITE="$ADRESSE/fokus?kiosk=1"
# An der Brett-Tür im Heimnetz weist sich das Display mit seinem Schlüssel aus.
[ -z "${SCHLUESSEL:-}" ] || SEITE="$SEITE&schluessel=$SCHLUESSEL"
# Das Profil liegt im Arbeitsspeicher: nichts schreibt dauernd auf die Speicherkarte, und nach einem Stromausfall
# fragt der Browser nicht, ob er Seiten wiederherstellen soll.
PROFIL="${XDG_RUNTIME_DIR:-/tmp}/alfred-kiosk-profil"
while true; do
  until curl -fsS -o /dev/null --max-time 5 "$ADRESSE/gesund"; do sleep 5; done
  chromium "$SEITE" --kiosk --ozone-platform=wayland --no-first-run --noerrdialogs --password-store=basic \
    --disable-pinch --disable-features=OverscrollHistoryNavigation \
    --user-data-dir="$PROFIL" --disk-cache-size=67108864 || true
  sleep 5
done
SKRIPT

cat > "$ORDNER/schirm.sh" <<'SKRIPT'
#!/usr/bin/env bash
# Schaltet das Licht des Displays nach Alfreds Zeiten (Einrichtungsseite, Karte „Display“):
# In den eingestellten Zeiten ist es an. Außerhalb geht es aus, sobald ein paar Minuten niemand getippt hat.
# Die Seite wird 20 Sekunden vorher schwarz. Der Tipp, der das Display weckt, weckt deshalb nur und hakt nichts ab.
#   schirm.sh waechter   läuft dauernd (aus dem Autostart)
#   schirm.sh ruhig|wach ruft swayidle auf, wenn die Ruhe beginnt bzw. jemand tippt
. "$HOME/.config/alfred-kiosk/einstellungen"
LAUF="${XDG_RUNTIME_DIR:-/tmp}"
RUHIG="$LAUF/alfred-kiosk-ruhig"      # gibt es, solange niemand tippt
STAND="$LAUF/alfred-kiosk-schirm"     # an | aus, wie zuletzt geschaltet
LAGE="$LAUF/alfred-kiosk-anzeige"     # Alfreds letzte Antwort

holen() {   # fragt Alfred, was gerade gilt. Antwortet er nicht, bleibt die letzte Antwort stehen.
  local keks=()
  [ -z "${SCHLUESSEL:-}" ] || keks=(-b "alfred_brett=$SCHLUESSEL")
  curl -fsS --max-time 5 "${keks[@]}" "$ADRESSE/api/fokus/anzeige" > "$LAGE.neu" 2>/dev/null && mv "$LAGE.neu" "$LAGE"
}
wert() { sed -n "s/.*\"$1\":\([a-z0-9]*\).*/\1/p" "$LAGE" 2>/dev/null; }   # liest ein Feld aus der Antwort: wert schlafen → true
schalten() {   # an | aus, nur wenn sich etwas ändert
  [ "$(cat "$STAND" 2>/dev/null)" = "$1" ] && return 0
  if [ "$1" = "aus" ]; then wlopm --off '*'; else wlopm --on '*'; fi
  echo "$1" > "$STAND"
}
pruefen() { if [ -e "$RUHIG" ] && [ "$(wert schlafen)" = "true" ]; then schalten aus; else schalten an; fi; }

case "${1:-}" in
  ruhig) touch "$RUHIG"; pruefen ;;
  wach)  rm -f "$RUHIG"; echo aus > "$STAND"; schalten an ;;   # beim Wecken immer wirklich einschalten
  pruefen) pruefen ;;
  waechter)
    rm -f "$RUHIG" "$STAND" "$LAGE"
    laeuft=""; helfer=""
    trap '[ -z "$helfer" ] || kill "$helfer" 2>/dev/null' EXIT
    while true; do
      holen
      ruhe="$(wert ruhe)"; [[ "$ruhe" =~ ^[0-9]+$ ]] && [ "$ruhe" -gt 0 ] || ruhe=10
      # Die Minuten wurden in Alfred geändert (oder es ist der erste Durchgang): den Wächter für die Ruhe neu stellen
      if [ "$ruhe" != "$laeuft" ]; then
        [ -z "$helfer" ] || kill "$helfer" 2>/dev/null
        rm -f "$RUHIG"
        swayidle -w timeout $(( ruhe * 60 )) "$0 ruhig" resume "$0 wach" &
        helfer=$!; laeuft="$ruhe"
      fi
      pruefen
      sleep 30
    done ;;
  *) echo "Aufruf: schirm.sh waechter|ruhig|wach|pruefen" >&2; exit 1 ;;
esac
SKRIPT
chmod +x "$ORDNER/brett.sh" "$ORDNER/schirm.sh"

# ── Autostart der Desktop-Sitzung ───────────────────────────────────────────
sag "$(t "In den Autostart eintragen" "Adding it to autostart")"
touch "$AUTOSTART"
block_raus
# eine fremde swayidle-Zeile (Bildschirmschonung) stilllegen, nicht löschen
sed -i 's/^\(swayidle .*\)$/# (von alfred-kiosk stillgelegt) \1/' "$AUTOSTART"
cat >> "$AUTOSTART" <<TEXT
$ANFANG
"\$HOME/.config/alfred-kiosk/brett.sh" &
"\$HOME/.config/alfred-kiosk/schirm.sh" waechter &
$ENDE
TEXT

case "$SPRACHE" in de*) ;; *) cat <<TEXT

Done. Now restart:

  sudo reboot

After that, the Raspberry Pi shows the board: $ADRESSE/fokus
You set when the display is on in Alfred: on the setup page, card “Display”.

If something is not right, kiosk/README.md lists the usual causes.
TEXT
exit 0 ;; esac
cat <<TEXT

Fertig. Jetzt neu starten:

  sudo reboot

Danach zeigt der Raspberry das Brett: $ADRESSE/fokus
Wann das Display an ist, stellst du in Alfred ein: auf der Einrichtungsseite, Karte Display.

Wenn etwas nicht stimmt, steht in kiosk/README.de.md, woran es meist liegt.
TEXT
