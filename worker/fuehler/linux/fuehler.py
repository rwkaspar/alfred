#!/usr/bin/env python3
"""Alfreds Fühler für Linux: meldet einmal in der Minute, ob an diesem Rechner gerade jemand arbeitet.

Mehr nicht: keine Fenster, keine Programmnamen, keine Inhalte. Nur „aktiv“ (Tastatur oder Maus in der letzten Minute benutzt,
Bildschirm nicht gesperrt) und wie lange nichts mehr kam. Bringt Alfreds Antwort einen Hinweis mit (eine kurze Pause, die Haltung
wechseln, etwas trinken), zeigt der Fühler ihn als Benachrichtigung.

Nur Python-Standardbibliothek. Der Zugang (Alfreds Adresse und der Schlüssel dieses Rechners) steht in
~/.config/alfred-fuehler/zugang.json. Trennt man den Rechner auf Alfreds Einrichtungsseite, hört der Fühler beim nächsten Puls auf.
Probe: python3 fuehler.py --probe (ein Puls, dann Ende).
"""
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

FASSUNG = "1"
PULS = 60                      # Sekunden zwischen zwei Pulsen
GETRENNT = 3                   # Ausgang, wenn Alfred den Rechner nicht mehr kennt: systemd startet dann nicht neu
KONF = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "alfred-fuehler", "zugang.json")
# Was der Fühler von der Arbeitsfläche braucht, um sie zu fragen und Benachrichtigungen zu zeigen
UMGEBUNG = ("DISPLAY", "WAYLAND_DISPLAY", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP", "DBUS_SESSION_BUS_ADDRESS", "XDG_SESSION_ID", "XAUTHORITY")


def log(*teile):
    print(*teile, flush=True)   # landet im Journal: journalctl --user -u alfred-fuehler


def befehl(args, zeit=5):
    """Ein Programm fragen. Die Ausgabe, oder None, wenn es das Programm nicht gibt oder es nicht klappt."""
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=zeit)
    except (OSError, subprocess.SubprocessError):
        return None
    return r.stdout.strip() if r.returncode == 0 else None


def umgebung_nachladen():
    """Ein Dienst, der vor der Arbeitsfläche startet, kennt DISPLAY und WAYLAND_DISPLAY noch nicht. Die Arbeitsfläche meldet sie
    später an systemd; von dort holt der Fühler sie, solange sie fehlen."""
    if os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"):
        return
    for zeile in (befehl(["systemctl", "--user", "show-environment"]) or "").splitlines():
        name, _, wert = zeile.partition("=")
        if name in UMGEBUNG and wert and not os.environ.get(name):
            os.environ[name] = wert


def gdbus(ziel, pfad, methode):
    return befehl(["gdbus", "call", "--session", "--dest", ziel, "--object-path", pfad, "--method", methode])


def zahl_aus(antwort):
    """Die Zahl aus einer Antwort von gdbus: "(uint64 1234,)", "(uint32 12,)" oder "(1234,)". Der Typ davor zählt nicht."""
    m = re.search(r"\((?:u?int(?:16|32|64)\s+)?(\d+),?\)", antwort or "")
    return int(m.group(1)) if m else None


def sitzung():
    """Die grafische Sitzung dieses Benutzers für loginctl."""
    return os.environ.get("XDG_SESSION_ID") or befehl(["loginctl", "show-user", str(os.getuid()), "-p", "Display", "--value"]) or None


def logind_werte(sitzung_id, *namen):
    args = ["loginctl", "show-session", sitzung_id]
    for n in namen:
        args += ["-p", n]
    werte = {}
    for zeile in (befehl(args) or "").splitlines():
        name, _, wert = zeile.partition("=")
        werte[name] = wert
    return werte


def leerlauf_ms():
    """Wie lange keine Eingabe kam (Millisekunden) und woher der Fühler das weiß. Nacheinander, was dieser Rechner kann.
    (None, "") heißt: Dieser Rechner verrät es nicht."""
    # GNOME, auch unter Wayland
    ms = zahl_aus(gdbus("org.gnome.Mutter.IdleMonitor", "/org/gnome/Mutter/IdleMonitor/Core", "org.gnome.Mutter.IdleMonitor.GetIdletime"))
    if ms is not None:
        return ms, "gnome"
    # KDE Plasma (und wer sonst org.freedesktop.ScreenSaver anbietet). KDE liefert Millisekunden (KIdleTime)
    ms = zahl_aus(gdbus("org.freedesktop.ScreenSaver", "/org/freedesktop/ScreenSaver", "org.freedesktop.ScreenSaver.GetSessionIdleTime"))
    if ms is not None:
        return ms, "screensaver"
    # X11 mit xprintidle
    if os.environ.get("DISPLAY"):
        aus = befehl(["xprintidle"]) or ""
        if aus.isdigit():
            return int(aus), "x11"
    # Zuletzt logind: weiß nur, ob die Sitzung als untätig gilt (meist erst nach einigen Minuten), also grob. Nur für eine grafische
    # Sitzung: Eine Anmeldung über SSH gilt dort immer als „nicht untätig“
    s = sitzung()
    if s:
        w = logind_werte(s, "IdleHint", "IdleSinceHint", "Type")
        if w.get("Type") not in ("x11", "wayland"):
            return None, ""
        if w.get("IdleHint") == "yes":
            seit = int(w.get("IdleSinceHint") or 0) / 1e6
            return (max(0, int((time.time() - seit) * 1000)) if seit else 10 ** 9), "loginctl"
        if w.get("IdleHint") == "no":
            return 0, "loginctl"
    return None, ""


def gesperrt():
    """Ist der Bildschirm gesperrt? Dann ist niemand da, auch wenn sich die Maus bewegt hat."""
    for ziel, pfad, methode in (("org.gnome.ScreenSaver", "/org/gnome/ScreenSaver", "org.gnome.ScreenSaver.GetActive"),
                                ("org.freedesktop.ScreenSaver", "/org/freedesktop/ScreenSaver", "org.freedesktop.ScreenSaver.GetActive")):
        antwort = gdbus(ziel, pfad, methode)
        if antwort is not None:
            return "true" in antwort
    s = sitzung()
    return bool(s) and logind_werte(s, "LockedHint").get("LockedHint") == "yes"


def gvariant_text(s):
    return "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'"


def zeigen(text):
    """Alfreds Hinweis als Benachrichtigung. Erst notify-send, sonst direkt über D-Bus."""
    if befehl(["notify-send", "--app-name=Alfred", "--icon=dialog-information", "--expire-time=20000", "Alfred", text]) is not None:
        return
    befehl(["gdbus", "call", "--session", "--dest", "org.freedesktop.Notifications", "--object-path", "/org/freedesktop/Notifications",
            "--method", "org.freedesktop.Notifications.Notify", "'Alfred'", "0", "'dialog-information'", "'Alfred'", gvariant_text(text),
            "[]", "{}", "20000"])


def messen():
    """Was der Puls meldet. Nur das."""
    umgebung_nachladen()
    ms, wie = leerlauf_ms()
    zu = gesperrt()
    return {
        "geraet": socket.gethostname()[:60],
        "aktiv": ms is not None and not zu and ms < PULS * 1000,
        "leerlauf_s": None if ms is None else min(ms // 1000, 10 ** 7),
        "gesperrt": zu,
        "wie": wie,
        "art": "linux",
        "fassung": FASSUNG,
    }


def puls(zugang, nutzlast):
    anfrage = urllib.request.Request(zugang["adresse"].rstrip("/") + "/api/fuehler/puls", data=json.dumps(nutzlast).encode(), method="POST",
                                     headers={"content-type": "application/json", "authorization": "Bearer " + zugang["schluessel"]})
    with urllib.request.urlopen(anfrage, timeout=30) as r:
        return json.loads(r.read().decode() or "{}")


WIE = {"gnome": "über GNOME", "screensaver": "über KDE", "x11": "über X11", "loginctl": "nur grob über loginctl"}
WIE_EN = {"gnome": "via GNOME", "screensaver": "via KDE", "x11": "via X11", "loginctl": "only roughly, via loginctl"}


def main():
    probe = "--probe" in sys.argv
    try:
        with open(KONF, encoding="utf-8") as f:
            zugang = json.load(f)
    except (OSError, ValueError):
        log(f"Der Zugang fehlt ({KONF}). Verbinde den Rechner auf Alfreds Einrichtungsseite neu.")
        return 1
    en = zugang.get("sprache") == "en"      # was beim Einrichten im Terminal steht
    nicht_erreicht = False
    while True:
        nutzlast = messen()
        try:
            antwort = puls(zugang, nutzlast)
            if nicht_erreicht:
                log("Alfred ist wieder erreichbar.")
                nicht_erreicht = False
            if antwort.get("hinweis"):
                zeigen(str(antwort["hinweis"])[:300])
            if probe:
                if nutzlast["wie"]:
                    print(f"Connected. This computer tells Alfred whether someone is there ({WIE_EN[nutzlast['wie']]})." if en
                          else f"Verbunden. Alfred hört von diesem Rechner, ob jemand da ist ({WIE[nutzlast['wie']]}).")
                else:
                    print("Connected, but this computer does not reveal whether someone is there. Under X11, the package xprintidle helps." if en
                          else "Verbunden, aber dieser Rechner verrät nicht, ob jemand da ist. Unter X11 hilft das Paket xprintidle.")
                return 0
        except urllib.error.HTTPError as e:
            if e.code == 401:
                log("Alfred kennt diesen Rechner nicht mehr (auf der Einrichtungsseite getrennt). Der Fühler hört auf.")
                if not probe:
                    befehl(["systemctl", "--user", "disable", "alfred-fuehler.service"])
                return GETRENNT
            log("Alfred hat den Puls nicht angenommen:", e.code)
            if probe:
                return 1
        except (urllib.error.URLError, OSError, ValueError) as e:
            if not nicht_erreicht:
                log("Alfred ist gerade nicht erreichbar:", type(e).__name__)
                nicht_erreicht = True
            if probe:
                print("Alfred cannot be reached from this computer right now. The sensor keeps trying, every minute." if en
                      else "Alfred ist von diesem Rechner aus gerade nicht erreichbar. Der Fühler versucht es weiter, jede Minute.")
                return 1
        time.sleep(PULS)


if __name__ == "__main__":
    sys.exit(main())
