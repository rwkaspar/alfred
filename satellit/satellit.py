"""Alfreds Brücke zu einem Sprachgerät im Haus (ESPHome-Sprachsatellit, zum Beispiel ein ReSpeaker Lite).

Das Gerät hört selbst auf sein Weckwort und schickt dann den Ton. Verstanden und beantwortet wird alles von Alfred:
Ton vom Gerät → Worker (Spracherkennung, Verstehen, Stimme) → Antwort als Tondatei, die das Gerät hier abholt.
Home Assistant braucht es dafür nicht. Ein Gerät hat aber nur eine Gegenstelle für Sprache: Solange ein anderes
Programm sie ist, wartet die Brücke und versucht es alle zwei Minuten wieder.

Vorsicht mit kleinen Geräten: Ein ReSpeaker Lite hat wenig Speicher. Mit drei Verbindungen zugleich (Home Assistant,
Brücke und noch ein Programm zum Nachsehen) ist er im Test neu gestartet, ebenso bei der Abfrage der Weckwort-Liste
durch ein Programm, das nicht seine Gegenstelle ist. Die Brücke fragt deshalb nur ab, was sie braucht.
"""
import asyncio
import base64
import json
import logging
import os
import re
import signal
import socket
import time
import uuid

import aiohttp
from aiohttp import web
from aioesphomeapi.api_pb2 import DisconnectRequest
from aioesphomeapi import (
    APIClient, LogLevel, MediaPlayerCommand, MediaPlayerEntityState, MediaPlayerFormatPurpose, MediaPlayerInfo, MediaPlayerState, ReconnectLogic, SensorInfo, SensorState, SwitchInfo, SwitchState,
    VoiceAssistantCommandFlag, VoiceAssistantEventType as E, VoiceAssistantFeature, VoiceAssistantTimerEventType as T,
)
from pysilero_vad import SileroVoiceActivityDetector

import ton
from sprechpause import ANFANG, ENDE, NICHTS, Sprechpause, Stuecke

GERAET = os.environ.get("SATELLIT_GERAET", "").strip()                     # Adresse des Geräts im Heimnetz
SCHLUESSEL_DATEI = os.environ.get("SATELLIT_SCHLUESSEL", "/run/geheim/schluessel")
ALFRED = os.environ.get("ALFRED_ADRESSE", "http://127.0.0.1:3098").rstrip("/")
PORT = int(os.environ.get("SATELLIT_PORT", "3095"))
TUER = os.environ.get("SATELLIT_TUER", "").strip()                         # Adresse dieses Rechners aus Sicht des Geräts. Leer: selbst herausfinden
STILLE = float(os.environ.get("SATELLIT_STILLE", "1.0"))                   # so viel Stille beendet einen Satz
# Welche Fassung hier läuft (Git-Kurzzeichen, beim Bauen eingesetzt). Alfred vergleicht sie mit seiner eigenen: Einmal lief die
# Brücke tagelang ohne die Ansagen, und niemand merkte es
FASSUNG = os.environ.get("ALFRED_FASSUNG", "").strip() or "unbekannt"
UHR_STELLEN = os.environ.get("SATELLIT_UHR_STELLEN", "") == "1"            # Zeitzone des Geräts stellen, wenn es dafür einen Dienst hat
# Gewünschtes Weckwort (Kennung wie in der Firmware, z. B. hey_alfred; mehrere mit Komma). Leer: Die Brücke fasst die Weckwörter nicht an.
WECKWORT = [w.strip() for w in os.environ.get("SATELLIT_WECKWORT", "").split(",") if w.strip()]
# Nach einer Antwort auf eine Frage hört das Gerät kurz ohne Weckwort weiter zu, damit ein Gespräch möglich ist. 0 schaltet das ab.
WEITER = os.environ.get("SATELLIT_WEITER", "1").strip() != "0"
NACHFRAGE_WARTEN = float(os.environ.get("SATELLIT_NACHFRAGE", "6"))        # so lange (Sekunden) wartet die Brücke dann auf den nächsten Satz
SPAETER_TON = 6.0                                                          # so viel länger als die Wartezeit, falls der Ton über den Funk spät kommt
# Alfred spricht Satz für Satz, während das Modell noch schreibt: Das Gerät spielt eine Tondatei, die noch wächst. 0 schaltet das ab,
# dann kommt die Antwort wie früher erst, wenn sie ganz fertig ist.
SATZWEISE = os.environ.get("SATELLIT_SATZWEISE", "1").strip() != "0"
ABHOLEN_WARTEN = 2.0
NICHT_ABGEHOLT_AUS = 3      # so oft hintereinander darf das Gerät eine wachsende Antwort verpassen, bevor sie nur noch im Ganzen kommt
# Kam ein Satz ohne Weckwort (das Gerät hat nach einer Antwort von selbst weiter zugehört), sagt die Brücke das Alfred dazu:
# Sein Gedächtnis lernt nur aus dem, was nach dem Weckwort gesagt wurde. Was danach im Raum fällt, kann von jedem sein.
OHNE_WECKWORT = {False: {}, True: {"x-ohne-weckwort": "1"}}
# Zum Nachsehen: "info" oder "debug" schreibt während eines Satzes und kurz danach ins Protokoll, was das Gerät meldet (nie den Wortlaut).
MITLESEN = os.environ.get("SATELLIT_MITLESEN", "").strip().lower()
NOCHMAL = 120                                                              # so oft (Sekunden) fragt die Brücke, ob das Gerät frei ist
# Lauter und leiser: so viele Stufen dreht ein Wunsch den Regler des Geräts. Es gibt zehn Stufen,
# „stufe 7“ stellt den Regler auf 0,7. Bei 0 ist das Gerät noch zu hören,
# es spielt dann mit seiner kleinsten Lautstärke (bei einem ReSpeaker Lite legt die Firmware fest, wie leise das ist).
SCHRITTE = {"lauter": 1, "leiser": -1, "viel lauter": 3, "viel leiser": -3}
STUFE = re.compile(r"stufe (\d{1,2})")
# So lange nach dem Übergeben einer Antwort oder Ansage gilt das, was das Gerät abspielt, als Alfreds Stimme (das Brett lässt seine
# Figur dann mitreden). Der Ton zum Weckwort und das Klingeln laufen über denselben Lautsprecher, die zählen nicht.
SPRECHEN_ANLAUF = 15.0
SPRECHEN_LUFT = 2.0                                                        # bis das Gerät die Antwort geholt hat und anfängt
# Timer und Wecker: Alfred sagt, wann es klingeln soll, die Brücke gibt dem Gerät zur Zeit Bescheid. Es klingelt
# dann selbst, bis jemand „Stopp“ sagt (oder 15 Minuten lang). War die Brücke so lange weg, dass es zu spät wäre, klingelt sie
# nicht mehr: Dann schreibt Alfred über Telegram.
ZU_SPAET = 90
KLINGEL_SCHALTER = "timer_ringing"                                         # so heißt der Schalter fürs Klingeln in der Firmware
# Ansagen nacheinander. Eine neue Ansage bricht am Gerät die laufende ab.
# Kommen beim schnellen Abhaken mehrere Feiern kurz hintereinander, schnitte jede die vorige ab. Darum wartet eine Ansage, bis die vorige zu
# Ende ist. Wartet sie zu lange, ist sie veraltet, und es warten nie mehr als drei.
ANSAGE_LUFT = 0.8                                                          # Pause nach einer Ansage (das Gerät holt die Datei erst)
# Was am Gerät los war, damit Alfred sagen kann, warum es rot blinkt: so lange und
# so viele Vorfälle bekommt Alfred mit jeder Meldung
VORFALL_HALTEN = 24 * 3600
VORFAELLE = 30
FUNK_SCHWACH = -75          # darunter kommt Ton oft nicht gleichmäßig an (dBm), siehe funk_text
FUNK_MESSUNGEN = 3          # so viele Messungen (je 10 s) hintereinander, bevor das WLAN als schwach oder wieder gut gilt
ANSAGE_VERALTET = 90
# Musik: So lange wartet sie höchstens, bis Alfred fertig gesprochen hat. Und erst so lange nach dem Start gilt ein „nichts
# spielt“ des Geräts als Ende der Musik (vorher lädt es noch)
MUSIK_WARTEN = 30.0
MUSIK_ANLAUF = 15.0
ANSAGEN_HOECHSTENS = 3


def log(*teile: object) -> None:
    print(time.strftime("%Y-%m-%dT%H:%M:%S"), *teile, flush=True)


def eigene_adresse(ziel: str) -> str:
    """Die Adresse dieses Rechners in dem Netz, in dem das Gerät steht."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect((ziel, 6053))
        return s.getsockname()[0]


def neue_lautstaerke(alt: float | None, wunsch: str) -> float | None:
    """Wohin der Regler soll. Unbekannter Wunsch: nirgendwohin. Kennt die Brücke den Stand nicht, geht sie von der Mitte aus."""
    if wunsch == "am lautesten":
        return 1.0
    if wunsch == "am leisesten":
        return 0.0
    stufe = STUFE.fullmatch(wunsch)
    if stufe:
        return min(10, int(stufe.group(1))) / 10
    if wunsch not in SCHRITTE:
        return None
    jetzt = 5 if alt is None else int(alt * 10 + 0.5)      # aufs Raster der zehn Stufen (am Gerät gestellt kann es dazwischen stehen)
    return min(10, max(0, jetzt + SCHRITTE[wunsch])) / 10


def wecker_lesen(liste: object, jetzt: float) -> dict[int, dict]:
    """Was Alfred klingeln lassen will, so wie es die Brücke braucht: Kennung → Art, Zeitpunkt (Unix-Zeit), ganze Dauer.
    Unbrauchbares und lange Vorbeigegangenes fällt weg."""
    aus: dict[int, dict] = {}
    for w in liste if isinstance(liste, list) else []:
        try:
            nr, um = int(w["id"]), float(w["um"])
        except (KeyError, TypeError, ValueError):
            continue
        if um < jetzt - ZU_SPAET:
            continue
        aus[nr] = {"art": "wecker" if w.get("art") == "wecker" else "timer", "um": um, "gesamt": max(0, int(w.get("gesamt") or 0))}
    return aus


def zeitzone_posix(name: str) -> str:
    """Die Zeitzone so geschrieben, wie kleine Geräte sie verstehen (Europe/Berlin → CET-1CEST,M3.5.0,M10.5.0/3)."""
    if not re.fullmatch(r"[A-Za-z0-9_+\-]+(/[A-Za-z0-9_+\-]+)*", name):
        return ""
    try:
        with open(f"/usr/share/zoneinfo/{name}", "rb") as f:
            teile = f.read().rstrip(b"\n").rsplit(b"\n", 1)
        return teile[1].decode("ascii") if len(teile) == 2 else ""
    except (OSError, UnicodeDecodeError):
        return ""


class Lauf:
    """Ein Satz: vom Weckwort bis zur Antwort."""

    def __init__(self, bruecke: "Bruecke", gespraech: str, nachfrage: bool = False):
        self.b, self.gespraech = bruecke, gespraech
        self.nachfrage = nachfrage  # das Gerät hört nach einer Antwort von selbst weiter zu, niemand hat das Weckwort gesagt
        self.puffer, self.rest = bytearray(), bytearray()
        self.pause = Sprechpause(stille=STILLE, warten=NACHFRAGE_WARTEN) if nachfrage else Sprechpause(stille=STILLE)
        self.stuecke, self.kennung = Stuecke(), uuid.uuid4().hex     # was schon gesagt ist, versteht Alfred, während noch gesprochen wird
        self.ausgang: asyncio.Future[str] = asyncio.get_running_loop().create_future()
        self.stumm = False          # ein abgelöster Lauf meldet dem Gerät nichts mehr
        # Fürs Protokoll, wenn nach dem Weckwort nichts ankommt (Ton zum Weckwort, aber kein Licht und keine Antwort).
        # Nur Zahlen über den Ton, nie der Ton selbst
        self.beginn = time.monotonic()
        self.erster_ton: float | None = None    # wann das erste Stück Ton kam (Sekunden nach dem Start)
        self.lautestes = -120.0                 # das lauteste Stück (dBFS)
        self.sprache = 0.0                      # wie sicher die Brücke höchstens war, dass jemand spricht (0 bis 1)
        self.vom_geraet: float | None = None    # wann das Gerät von sich aus aufgehört hat zu senden
        bruecke.vad.reset()

    def melde(self, was: E, daten: dict[str, str] | None = None) -> None:
        if not self.stumm:
            self.b.melde(was, daten)

    def ton(self, daten: bytes) -> None:
        """Ein Stück Ton vom Gerät. Stückweise wird geprüft, ob gerade jemand spricht."""
        if self.ausgang.done():
            return
        if self.erster_ton is None:
            self.erster_ton = time.monotonic() - self.beginn
        self.puffer += daten
        self.rest += daten
        n = self.b.vad.chunk_bytes()
        while len(self.rest) >= n and not self.ausgang.done():
            stueck = bytes(self.rest[:n])
            del self.rest[:n]
            wahrscheinlich = self.b.vad(stueck)
            self.sprache = max(self.sprache, wahrscheinlich)
            self.lautestes = max(self.lautestes, ton.pegel(stueck))
            was = self.pause.weiter(n / 32000, wahrscheinlich)
            stueck_fertig = self.stuecke.weiter(n / 32000, wahrscheinlich >= self.pause.schwelle, len(self.puffer) - len(self.rest))
            if stueck_fertig and self.pause.im_satz:
                nr, von, bis = stueck_fertig
                self.b.mithoeren(self.kennung, nr, bytes(self.puffer[von:bis]))
            if was == ANFANG:
                self.melde(E.VOICE_ASSISTANT_STT_VAD_START)
            elif was:
                self.ausgang.set_result(was)

    def schluss(self) -> None:
        """Das Gerät hat von sich aus aufgehört zu senden."""
        if not self.ausgang.done():
            self.vom_geraet = time.monotonic() - self.beginn
            self.ausgang.set_result(ENDE if self.pause.im_satz else NICHTS)

    def ton_bericht(self) -> str:
        """Was vom Gerät ankam, in Zahlen: Daran ist zu sehen, ob es keinen Ton schickte, nur leisen oder Ton ohne Stimme."""
        if self.erster_ton is None:
            return f"Das Gerät hat keinen Ton geschickt (gewartet {time.monotonic() - self.beginn:.0f} s)"
        teile = [f"{len(self.puffer) / 32000:.1f} s Ton in {time.monotonic() - self.beginn:.0f} s, das erste Stück nach {self.erster_ton:.1f} s",
                 f"am lautesten {self.lautestes:.0f} dBFS", f"Stimme höchstens zu {self.sprache:.0%} sicher"]
        if self.vom_geraet is not None:
            teile.append(f"das Gerät hörte nach {self.vom_geraet:.1f} s von sich aus auf")
        return ", ".join(teile)

    async def laufen(self) -> None:
        strom = adresse = hueter = None
        try:
            await asyncio.sleep(0.05)       # erst geht die Zusage an das Gerät, dann die Meldungen
            if SATZWEISE and self.b.satzweise and self.b.format[0] == "flac":
                # Die Adresse der Antwort bekommt das Gerät schon jetzt. Abholen darf es sie, sobald der erste Satz gesprochen ist
                strom = ton.Strom(self.b.format[1], self.b.format[2])
                adresse = f"{self.b.basis}/ton/{self.b.ablage.legen(strom, 'flac', 'audio/flac')}"
            self.melde(E.VOICE_ASSISTANT_RUN_START, {"url": adresse} if adresse else None)
            self.melde(E.VOICE_ASSISTANT_STT_START)
            # Solange das Gerät zuhört, ist es für das Weckwort taub: „Hey Alfred“ hält dann nur das Zuhören an. Ohne erkannte Stimme ist
            # deshalb nach der Wartezeit Schluss, gemessen an der Uhr. Die Sprechpause zählt nur den Ton, der ankommt: Kam nach einer Antwort
            # gar keiner oder nur tröpfchenweise (fast eine Minute), wartete sie bis zur Obergrenze von 45 s
            angefangen = time.monotonic()
            while not self.ausgang.done():
                vergangen = time.monotonic() - angefangen
                if vergangen >= 45 or (not self.pause.im_satz and vergangen >= self.pause.warten + SPAETER_TON):
                    self.ausgang.set_result(NICHTS)     # das Gerät schickt keinen Ton, zu wenig oder keine Stimme
                    break
                await asyncio.sleep(0.1)
            was = self.ausgang.result()
            self.melde(E.VOICE_ASSISTANT_STT_VAD_END)
            if was == NICHTS:
                if self.nachfrage:          # nach einer Antwort ist Schweigen das Übliche: still aufhören, ohne Fehlermeldung am Gerät
                    log(f"Keine Nachfrage, das Gerät wartet wieder auf das Weckwort. {self.ton_bericht()}.")
                    return
                log(f"Weckwort, aber niemand hat etwas gesagt. {self.ton_bericht()}.")
                self.b.vorfall("nichts_gesagt")
                self.melde(E.VOICE_ASSISTANT_ERROR, {"code": "stt-no-text-recognized", "message": "Niemand hat etwas gesagt."})
                return
            beginn = time.monotonic()
            aufnahme = ton.wav16(bytes(self.puffer))
            if strom is None:
                self.im_ganzen(await self.b.fragen(aufnahme, self.nachfrage), beginn)
                return
            saetze, erster, weiter = 0, 0.0, False
            schon = (self.kennung, self.stuecke.nr) if self.stuecke.nr and not self.stuecke.offen else None
            async for e in self.b.fragen_strom(aufnahme, self.nachfrage, schon):
                if "ganz" in e:             # ein Alfred, der noch nicht satzweise antwortet
                    self.im_ganzen(e["ganz"], beginn)
                    return
                if "verstanden" in e:
                    if not self.verstanden(e):
                        return
                elif e.get("lautstaerke"):  # vor dem ersten Satz: Die Bestätigung kommt schon in der neuen Lautstärke
                    self.b.lautstaerke_stellen(str(e["lautstaerke"]))
                elif e.get("ton"):
                    # Nach einem Komma geht der Satz gleich weiter, nach einem Satzende folgt eine kleine Pause
                    strom.dazu(base64.b64decode(e["ton"]), 0.15 if str(e.get("satz") or "").rstrip().endswith((",", ";", ":")) else 0.4)
                    saetze += 1
                    if len(str(e.get("satz") or "")) >= 8:
                        self.b.wortlaut.append(str(e["satz"])[:14].lower())
                    if saetze > 1:
                        continue
                    # Der erste Satz ist gesprochen: Das Gerät fängt an zu spielen, die nächsten Sätze kommen in dieselbe Datei
                    erster = time.monotonic() - beginn
                    weiter = WEITER and bool(e.get("weiter"))
                    self.b.nachfrage_bis = time.monotonic() + 120 if weiter else 0.0
                    hueter = asyncio.create_task(strom.luecke_fuellen())
                    self.melde(E.VOICE_ASSISTANT_INTENT_PROGRESS, {"tts_start_streaming": "1"})
                    self.melde(E.VOICE_ASSISTANT_INTENT_END, {"conversation_id": self.gespraech, "continue_conversation": "1" if weiter else "0"})
                    self.melde(E.VOICE_ASSISTANT_TTS_START, {"text": str(e.get("satz") or "…")[:480]})
                    self.b.gleich_sprechen()
                    self.melde(E.VOICE_ASSISTANT_TTS_END, {"url": adresse})
                    self.b.mitlesen_an(60)
                elif e.get("fehler"):
                    raise RuntimeError(str(e["fehler"]))
                elif e.get("ende"):
                    break
            if not saetze:
                raise RuntimeError("Alfred hat nichts gesagt.")
            strom.schliessen()
            if not strom.abgeholt:          # dem Gerät einen Augenblick lassen: Es holt die Datei, sobald es vom ersten Satz weiß
                await asyncio.sleep(ABHOLEN_WARTEN)
            if strom.abgeholt:
                self.b.nicht_abgeholt = 0
            else:
                # Einmal verpasst ist bei schlechtem Funk kein Grund, das satzweise Sprechen ganz abzuschalten
                self.b.nicht_abgeholt += 1
                if self.b.nicht_abgeholt >= NICHT_ABGEHOLT_AUS:
                    self.b.satzweise = False
                    log(f"Das Gerät hat {NICHT_ABGEHOLT_AUS} wachsende Antworten hintereinander nicht abgeholt. Bis zum nächsten Start der Brücke kommen sie wieder im Ganzen.")
                else:
                    log("Das Gerät hat die Antwort nicht abgeholt, während sie noch wuchs (bei schlechtem Funk kommt das vor). Die nächste kommt wieder Satz für Satz.")
            rest = strom.rest()
            self.b.spricht_noch(rest)
            # Der nächste Start nach dieser Antwort ist dann das Gerät selbst, nicht das Weckwort (siehe im_ganzen)
            self.b.nachfrage_bis = time.monotonic() + rest + 25 if weiter else 0.0
            self.b.mitlesen_an(rest + 25)
            # Was gesagt wurde, steht nicht im Protokoll: nur wie lang es war und wie lange Alfred brauchte
            log(f"{'Nachfrage' if self.nachfrage else 'Satz'} von {len(self.puffer) / 32000:.1f} s: erster Ton nach {erster:.1f} s, "
                f"Antwort {strom.sekunden:.1f} s lang in {saetze} {'Stück' if saetze == 1 else 'Stücken'}, fertig nach {time.monotonic() - beginn:.1f} s"
                f"{', das Gerät hört danach weiter zu' if weiter else ''}{self.b.funk_text()}.")
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            log("Das hat nicht geklappt:", type(e).__name__, str(e)[:160])
            self.b.vorfall("alfred_fehler")
            self.melde(E.VOICE_ASSISTANT_ERROR, {"code": "alfred", "message": "Alfred antwortet gerade nicht."})
        finally:
            if hueter:
                hueter.cancel()
            if strom:
                strom.schliessen()
            self.melde(E.VOICE_ASSISTANT_RUN_END)

    def verstanden(self, a: dict) -> bool:
        """Was Alfred gehört hat, geht ans Gerät. Hat er nichts verstanden, bleibt es still (nach dem Weckwort mit Fehlermeldung)."""
        if not a.get("verstanden"):
            log(f"Ton, aber nichts verstanden. {self.ton_bericht()}.")
            if not self.nachfrage:
                self.b.vorfall("nicht_verstanden")
                self.melde(E.VOICE_ASSISTANT_ERROR, {"code": "stt-no-text-recognized", "message": "Das habe ich nicht verstanden."})
            return False
        self.b.wortlaut = [str(a["verstanden"])[:14].lower()] if len(str(a["verstanden"])) >= 8 else []
        self.melde(E.VOICE_ASSISTANT_STT_END, {"text": str(a["verstanden"])[:480]})
        self.melde(E.VOICE_ASSISTANT_INTENT_START)
        return True

    def im_ganzen(self, a: dict, beginn: float) -> None:
        """Die Antwort liegt fertig vor: als eine Tondatei ans Gerät."""
        if not self.verstanden(a):
            return
        # Hat Alfred auf eine Frage geantwortet, bleibt das Gespräch offen: Das Gerät hört nach der Antwort von selbst weiter zu
        weiter = WEITER and bool(a.get("weiter"))
        if a.get("lautstaerke"):
            self.b.lautstaerke_stellen(str(a["lautstaerke"]))
        wav = base64.b64decode(a["ton"])
        laenge = ton.dauer(wav)
        # Der nächste Start nach dieser Antwort ist dann das Gerät selbst, nicht das Weckwort. Es nennt das Weckwort trotzdem noch
        # einmal mit, daran lässt es sich also nicht erkennen: nur an der Zeit (Antwort abspielen und etwas Luft)
        self.b.nachfrage_bis = time.monotonic() + laenge + 25 if weiter else 0.0
        if len(str(a.get("antwort") or "")) >= 8:
            self.b.wortlaut.append(str(a["antwort"])[:14].lower())
        self.melde(E.VOICE_ASSISTANT_INTENT_END, {"conversation_id": self.gespraech, "continue_conversation": "1" if weiter else "0"})
        self.melde(E.VOICE_ASSISTANT_TTS_START, {"text": str(a["antwort"])[:480]})
        self.b.gleich_sprechen()
        self.melde(E.VOICE_ASSISTANT_TTS_END, {"url": self.b.tondatei(wav)})
        self.b.spricht_noch(laenge)
        self.b.mitlesen_an(laenge + 25)          # so lange kann das Abspielen dauern
        # Was gesagt wurde, steht nicht im Protokoll: nur wie lang es war und wie lange Alfred brauchte
        log(f"{'Nachfrage' if self.nachfrage else 'Satz'} von {len(self.puffer) / 32000:.1f} s beantwortet in {time.monotonic() - beginn:.1f} s, "
            f"die Antwort ist {laenge:.1f} s lang{', das Gerät hört danach weiter zu' if weiter else ''}{self.b.funk_text()}.")


class Bruecke:
    def __init__(self, schluessel: str | None):
        self.cli = APIClient(GERAET, 6053, None, client_info="Alfred", noise_psk=schluessel)
        self.vad = SileroVoiceActivityDetector()
        self.ablage = ton.Ablage()
        self.netz: aiohttp.ClientSession | None = None
        self.basis = ""                                  # unter dieser Adresse holt das Gerät die Antwort ab
        self.name, self.lage, self.wer = GERAET, "getrennt", ""
        self.format: tuple[str, int, int] = ("flac", 48000, 1)
        self.dienste: dict = {}
        self.lauf: Lauf | None = None
        self.lauf_aufgabe: asyncio.Task | None = None
        self.anmeldung: asyncio.Task | None = None
        self.abmelden = None
        self.mitlesen_ende = None
        self.ich = "Alfred"                              # so nennt das Gerät diese Brücke: „Alfred (Adresse)“
        self.belegt_von: str | None = None
        self.weckworte: list[str] = []                   # auf diese Weckwörter hört das Gerät gerade
        self.weckwort_gefragt = 0.0
        self.weckwort_gesperrt = False
        self.nachfrage_bis = 0.0                         # bis dahin gilt ein neuer Start als Nachfrage ohne Weckwort
        self.satzweise = True                            # aus, sobald das Gerät mehrere wachsende Antworten hintereinander nicht abgeholt hat
        self.nicht_abgeholt = 0
        self.laut_bis = 0.0                              # bis dahin stehen die Meldungen des Geräts im Protokoll
        self.wortlaut: list[str] = []                    # Anfänge des zuletzt Gesagten: Zeilen damit kommen nie ins Protokoll
        self.laut_aufgabe: asyncio.Task | None = None
        self.absturz: dict[str, str] = {}                # was das Gerät über einen Absturz vor seinem letzten Start meldet
        self.abstuerze: set[str] = set()                 # schon als Vorfall gemerkt: Das Gerät meldet denselben bei jedem Anmelden wieder
        self.vorfaelle: list[dict] = []                  # was am Gerät zuletzt los war, für Alfreds Antworten (vorfall)
        self.funk_schwach = False                        # das WLAN gilt gerade als schwach
        self.funk_zaehler = 0                            # Messungen hintereinander auf der anderen Seite der Schwelle
        self.funk_schwach_tief: float | None = None      # der schwächste Wert, solange es schwach ist
        self.modell = ""                                 # die Software des Geräts (Projektname), daran hängt, was sein Licht bedeutet
        self.funk_nach_anmelden = False                  # die erste WLAN-Messung nach dem Anmelden kommt ins Protokoll
        self.weg_seit = 0.0
        self.geaendert = asyncio.Event()
        self.lautsprecher: int | None = None             # Kennung des Lautstärkereglers (Media Player) am Gerät
        self.lautstaerke: float | None = None            # wie er steht (0 bis 1), so wie das Gerät es meldet
        self.funk_messer: int | None = None              # Kennung des Messwerts für die WLAN-Signalstärke am Gerät
        self.funk: float | None = None                   # zuletzt gemessen (dBm)
        self.funk_tief: float | None = None              # der schwächste Wert seit der letzten Antwort
        self.wecker: dict[int, dict] = {}                # was klingeln soll: Kennung → {art, um, gesamt}
        self.wecker_aufgaben: dict[int, asyncio.Task] = {}
        self.am_geraet: set[int] = set()                 # Timer, die das Gerät gerade an seinem Licht zeigt
        self.geklingelt: list[int] = []                  # an Alfred zu melden
        self.angesagt: list[str] = []                    # Ansagen, die wirklich gespielt wurden: an Alfred zu melden (Gleichlauf)
        self.ansage_ende = 0.0                           # bis dahin spielt das Gerät noch eine Ansage
        self.ansage_schlange: list[tuple[float, dict]] = []  # wartende Ansagen: (angekommen, Ansage)
        self.ansage_aufgabe: asyncio.Task | None = None
        self.klingel_schalter: int | None = None         # der Schalter, der am Gerät an ist, solange es klingelt
        self.klingelt: list[int] = []                    # was gerade klingelt: Nach dem „Stopp“ sagt Alfred, wofür es war
        self.spricht = False                             # das Gerät spielt gerade ab, was Alfred sagt (für die Figur auf dem Brett)
        self.sprechen_bis = 0.0                          # bis dahin gilt ein Abspielen als Alfreds Stimme (SPRECHEN_ANLAUF)
        self.musik = ""                                  # welcher Sender gerade läuft (leer: keine Musik)
        self.musik_seit = 0.0
        self.musik_lief = False                          # hat das Gerät den Sender schon gespielt?
        self.musik_fehler = ""                           # ein Sender, der nicht ankam: Alfred sagt es (einmal)
        self.musik_aufgabe: asyncio.Task | None = None

    # ── Wie es steht ──────────────────────────────────────────────────────────
    def vorfall(self, art: str, um: float | None = None, **mehr: object) -> None:
        """Merken, was am Gerät los war: Danach kann Alfred sagen, warum es rot blinkte, nicht reagierte oder stockte. Nur die Art, die Zeit
        und Zahlen, nie Ton oder Wortlaut. Alfred bekommt die Liste mit jeder Meldung."""
        jetzt = time.time()
        neu = {"um": round(um if um is not None else jetzt), "art": art, **mehr}
        self.vorfaelle = [v for v in self.vorfaelle if jetzt - v["um"] < VORFALL_HALTEN][-(VORFAELLE - 1):] + [neu]
        self.geaendert.set()

    def funk_messen(self, dbm: float) -> None:
        """Wird das WLAN schwach oder wieder gut? Erst nach mehreren Messungen hintereinander, sonst wäre jeder kurze Einbruch
        ein Vorfall. Wieder gut ist es erst ein Stück über der Schwelle."""
        if self.funk_schwach:
            self.funk_schwach_tief = dbm if self.funk_schwach_tief is None else min(self.funk_schwach_tief, dbm)
        drueben = dbm >= FUNK_SCHWACH + 5 if self.funk_schwach else dbm <= FUNK_SCHWACH
        self.funk_zaehler = self.funk_zaehler + 1 if drueben else 0
        if self.funk_zaehler < FUNK_MESSUNGEN:
            return
        self.funk_zaehler = 0
        if self.funk_schwach:
            self.funk_schwach = False
            log(f"WLAN wieder gut: {dbm:.0f} dBm.")
            self.vorfall("wlan_gut", dbm=round(dbm), tief=round(self.funk_schwach_tief if self.funk_schwach_tief is not None else dbm))
            self.funk_schwach_tief = None
        else:
            self.funk_schwach, self.funk_schwach_tief = True, dbm
            log(f"WLAN schwach: {dbm:.0f} dBm. Alfreds Stimme kann stocken.")
            self.vorfall("wlan_schwach", dbm=round(dbm))

    def weg_seit_uhr(self) -> int | None:
        """Seit wann (Uhrzeit, Sekunden seit 1970) das Gerät nicht verbunden ist."""
        return round(time.time() - (time.monotonic() - self.weg_seit)) if self.weg_seit else None

    def setze(self, lage: str, wer: str = "") -> None:
        if (lage, wer) == (self.lage, self.wer):
            return
        self.lage, self.wer = lage, wer
        log({"bereit": f"„{self.name}“ hört jetzt auf Alfred.",
             "belegt": f"„{self.name}“ ist noch vergeben an: {wer}. Alfred wartet und versucht es alle zwei Minuten wieder.",
             "getrennt": f"Keine Verbindung zu „{self.name}“.",
             "schluessel": "Der Schlüssel des Geräts fehlt oder passt nicht (~/.config/alfred/respeaker-schluessel).",
             "kann-nicht": f"„{self.name}“ kann keinen Ton an Alfred schicken.",
             "aus": "Die Brücke hört auf."}.get(lage, lage))
        self.geaendert.set()

    async def stand_melden(self) -> None:
        """Alfred sagen, wie es um das Gerät steht: bei jeder Änderung und sonst einmal in der Minute."""
        while True:
            self.geaendert.clear()
            await self.einmal_melden()
            try:
                await asyncio.wait_for(self.geaendert.wait(), 60)
            except asyncio.TimeoutError:
                pass

    async def einmal_melden(self) -> None:
        try:
            laut = None if self.lautstaerke is None else round(self.lautstaerke * 100)
            gemeldet, gesagt = list(self.geklingelt), list(self.angesagt)
            async with self.netz.post(f"{ALFRED}/api/satellit/stand", json={"name": self.name, "lage": self.lage, "wer": self.wer,
                                                                           "weckwort": ", ".join(self.weckworte), "lautstaerke": laut,
                                                                           "geklingelt": gemeldet, "angesagt": gesagt,
                                                                           "spricht": self.spricht, "fassung": FASSUNG,
                                                                           "vorfaelle": self.vorfaelle, "modell": self.modell,
                                                                           "wlan": None if self.funk is None else round(self.funk),
                                                                           "weg_seit": self.weg_seit_uhr(), "musik": self.musik,
                                                                           **({"musik_fehler": self.musik_fehler} if self.musik_fehler else {})},
                                      timeout=aiohttp.ClientTimeout(total=10)) as a:
                antwort = await a.json(content_type=None) if a.status == 200 else None
            if not isinstance(antwort, dict):
                return
            self.geklingelt = [n for n in self.geklingelt if n not in gemeldet]
            self.musik_fehler = ""
            self.angesagt = self.angesagt[len(gesagt):]
            # Ein Wunsch aus dem Chat („Sag dem Gerät, es soll leiser sein“) kommt mit der Antwort
            if antwort.get("lautstaerke"):
                self.lautstaerke_stellen(str(antwort["lautstaerke"]))
            if "wecker" in antwort:
                self.wecker_abgleichen(wecker_lesen(antwort["wecker"], time.time()))
            if isinstance(antwort.get("ansage"), dict):
                self.ansage_annehmen(antwort["ansage"])
            if isinstance(antwort.get("musik"), dict):
                self.musik_annehmen(antwort["musik"])
        except Exception:  # noqa: BLE001   Alfred ist gerade nicht da: beim nächsten Mal wieder
            pass

    async def neues_abwarten(self) -> None:
        """Bei Alfred auf Neues warten (ein Timer, ein Wunsch aus dem Chat). Gibt es etwas, meldet sich die Brücke sofort
        und bekommt es mit der Antwort. Ein Alfred ohne diese Tür: dann eben mit der Meldung einmal in der Minute."""
        while True:
            try:
                async with self.netz.get(f"{ALFRED}/api/satellit/warten", timeout=aiohttp.ClientTimeout(total=75)) as a:
                    antwort = await a.json(content_type=None) if a.status == 200 else None
                if not isinstance(antwort, dict):
                    await asyncio.sleep(60)
                elif antwort.get("neu"):
                    self.geaendert.set()
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001   Alfred ist gerade nicht da
                await asyncio.sleep(10)

    # ── Timer und Wecker ──────────────────────────────────────────────────────
    def wecker_abgleichen(self, neu: dict[int, dict]) -> None:
        """Alfreds Liste übernehmen: Neues wird gestellt, Abgesagtes abgebrochen, Verschobenes neu gestellt."""
        for nr in list(self.wecker_aufgaben):
            if nr not in neu or neu[nr]["um"] != self.wecker.get(nr, {}).get("um"):
                self.wecker_aufgaben.pop(nr).cancel()
                if nr in self.am_geraet:
                    self.timer_weg(nr)
        for nr, w in neu.items():
            if nr not in self.wecker_aufgaben:
                self.wecker_aufgaben[nr] = asyncio.create_task(self.klingeln_um(nr, w))
                log(f"{'Timer' if w['art'] == 'timer' else 'Wecker'} gestellt, klingelt in {max(0, w['um'] - time.time()):.0f} s.")
        self.wecker = neu
        self.timer_zeigen()

    def timer_zeigen(self) -> None:
        """Dem Gerät die laufenden Timer sagen: Sein Licht zählt dann mit. Klingeln lässt es erst die Brücke, zur Zeit.
        Den Namen bekommt das Gerät nicht, es schreibt ihn sonst in seine Meldungen."""
        if self.lage != "bereit":
            return
        for nr, w in self.wecker.items():
            rest = int(w["um"] - time.time())
            if w["art"] != "timer" or nr in self.am_geraet or rest <= 0:
                continue
            try:
                self.cli.send_voice_assistant_timer_event(T.VOICE_ASSISTANT_TIMER_STARTED, str(nr), "", w["gesamt"] or rest, rest, True)
                self.am_geraet.add(nr)
            except Exception as e:  # noqa: BLE001
                log("Timer ließ sich dem Gerät nicht zeigen:", type(e).__name__)

    def timer_weg(self, nr: int) -> None:
        self.am_geraet.discard(nr)
        try:
            self.cli.send_voice_assistant_timer_event(T.VOICE_ASSISTANT_TIMER_CANCELLED, str(nr), "", 0, 0, False)
        except Exception:  # noqa: BLE001   ist das Gerät weg, hat es den Timer ohnehin vergessen
            pass

    async def klingeln_um(self, nr: int, w: dict) -> None:
        warten = w["um"] - time.time()
        if warten > 0:
            await asyncio.sleep(warten)
        if time.time() - w["um"] > ZU_SPAET or self.lage != "bereit":
            log(f"{'Timer' if w['art'] == 'timer' else 'Wecker'} konnte nicht klingeln, das Gerät ist nicht da. Alfred schreibt es über Telegram.")
            return
        self.klingeln(nr, w)

    def klingeln(self, nr: int, w: dict) -> None:
        """Das Gerät klingeln lassen. Für die Firmware ist es ein Timer, der abgelaufen ist: Sie klingelt, bis jemand „Stopp“ sagt."""
        try:
            self.cli.send_voice_assistant_timer_event(T.VOICE_ASSISTANT_TIMER_FINISHED, str(nr), "", w["gesamt"], 0, False)
        except Exception as e:  # noqa: BLE001
            log("Klingeln ging nicht:", type(e).__name__)
            return
        self.am_geraet.discard(nr)
        self.geklingelt.append(nr)
        self.geaendert.set()
        log(f"{'Timer' if w['art'] == 'timer' else 'Wecker'} klingelt.")
        if self.klingel_schalter is None:   # ohne den Schalter weiß die Brücke nicht, wann Ruhe ist: gleich sagen, wofür es war
            asyncio.create_task(self.ansagen([nr]))
        else:
            self.klingelt.append(nr)

    def ansage_spielen(self, a: dict) -> bool:
        """Alfred sagt von sich aus etwas (eine Erinnerung). Nur wenn das Gerät
        frei ist: Spricht gerade jemand mit Alfred oder klingelt es, fällt die Ansage weg (sie steht ohnehin in Telegram)."""
        beschaeftigt = (self.lauf_aufgabe is not None and not self.lauf_aufgabe.done()) or bool(self.klingelt)
        if not a.get("ton") or self.lautsprecher is None or self.lage != "bereit" or beschaeftigt:
            log("Eine Ansage von Alfred fällt weg: " + ("das Gerät ist gerade beschäftigt." if beschaeftigt else "das Gerät ist nicht bereit."))
            return False
        try:
            wav = base64.b64decode(a["ton"])
            if len(str(a.get("text") or "")) >= 8:
                self.wortlaut.append(str(a["text"])[:14].lower())
            self.gleich_sprechen()
            self.cli.media_player_command(self.lautsprecher, media_url=self.tondatei(wav), announcement=True)
        except Exception as e:  # noqa: BLE001
            log("Ansage ging nicht:", type(e).__name__)
            return False
        self.ansage_ende = time.monotonic() + ton.dauer(wav) + ANSAGE_LUFT
        log(f"Alfred sagt von sich aus etwas ({ton.dauer(wav):.1f} s){self.funk_text()}.")
        # Alfred erfährt, dass es wirklich gesagt wurde (und nicht wegfiel): Dann weiß er es auch im nächsten Gespräch
        self.angesagt = (self.angesagt + [str(a.get("text") or "")[:480]])[-5:]
        self.geaendert.set()
        return True

    def ansage_annehmen(self, a: dict) -> None:
        """Eine Ansage von Alfred: gleich spielen, wenn das Gerät gerade nichts ansagt, sonst hinten anstellen."""
        if not self.ansage_schlange and time.monotonic() >= self.ansage_ende:
            self.ansage_spielen(a)
            return
        self.ansage_schlange.append((time.monotonic(), a))
        if len(self.ansage_schlange) > ANSAGEN_HOECHSTENS:
            self.ansage_schlange.pop(0)
            log("Eine Ansage von Alfred fällt weg: Es warten schon zu viele.")
        if self.ansage_aufgabe is None or self.ansage_aufgabe.done():
            self.ansage_aufgabe = asyncio.create_task(self.ansagen_nacheinander())

    async def ansagen_nacheinander(self) -> None:
        while self.ansage_schlange:
            warten = self.ansage_ende - time.monotonic()
            if warten > 0:
                await asyncio.sleep(warten)
                continue                    # inzwischen kann eine andere Ansage gespielt worden sein
            angekommen, a = self.ansage_schlange.pop(0)
            if time.monotonic() - angekommen > ANSAGE_VERALTET:
                log("Eine Ansage von Alfred fällt weg: Sie hat zu lange gewartet.")
                continue
            self.ansage_spielen(a)

    async def ansagen(self, nummern: list[int]) -> None:
        """Nach dem Klingeln sagt Alfred, wofür es war („Die Zeit für die Nudeln ist um“)."""
        await asyncio.sleep(0.8)            # das Gerät hört erst ganz auf zu klingeln
        for nr in nummern:
            try:
                async with self.netz.post(f"{ALFRED}/api/satellit/klingeln", json={"id": nr}, timeout=aiohttp.ClientTimeout(total=30)) as a:
                    antwort = await a.json(content_type=None) if a.status == 200 else None
                if not isinstance(antwort, dict) or not antwort.get("ton") or self.lautsprecher is None or self.lage != "bereit":
                    continue
                wav = base64.b64decode(antwort["ton"])
                if len(str(antwort.get("text") or "")) >= 8:
                    self.wortlaut.append(str(antwort["text"])[:14].lower())
                self.gleich_sprechen()
                self.cli.media_player_command(self.lautsprecher, media_url=self.tondatei(wav), announcement=True)
                self.ansage_ende = time.monotonic() + ton.dauer(wav) + ANSAGE_LUFT
                await asyncio.sleep(ton.dauer(wav) + 0.5)
            except Exception as e:  # noqa: BLE001
                log("Ansage nach dem Klingeln ging nicht:", type(e).__name__)

    # ── Verbindung zum Gerät ──────────────────────────────────────────────────
    async def verbunden(self) -> None:
        info = await self.cli.device_info()
        self.name = info.friendly_name or info.name
        self.modell = str(getattr(info, "project_name", "") or getattr(info, "model", "") or "")[:80]
        self.funk_nach_anmelden = True
        kann = info.voice_assistant_feature_flags_compat(self.cli.api_version)
        if not (kann & VoiceAssistantFeature.VOICE_ASSISTANT and kann & VoiceAssistantFeature.API_AUDIO):
            self.setze("kann-nicht")
            return
        teile, dienste = await self.cli.list_entities_services()
        self.dienste = {d.name: d for d in dienste}
        self.lautsprecher = self.klingel_schalter = self.funk_messer = None
        for teil in teile:
            if isinstance(teil, SwitchInfo) and teil.object_id == KLINGEL_SCHALTER:
                self.klingel_schalter = teil.key
            if isinstance(teil, SensorInfo) and teil.unit_of_measurement == "dBm":
                self.funk_messer = teil.key                 # die WLAN-Signalstärke (geraet/respeaker-lite.yaml)
            if isinstance(teil, MediaPlayerInfo):
                for f in teil.supported_formats:
                    if f.purpose == MediaPlayerFormatPurpose.ANNOUNCEMENT:
                        self.format = (f.format, f.sample_rate, f.num_channels)
                        self.lautsprecher = teil.key        # der Media Player, über den Alfreds Antworten laufen
                    elif f.sample_rate and f.num_channels:
                        self.ablage.radio_format = (f.sample_rate, f.num_channels)   # so spielt er Musik (ton.Umwandler)
                if self.lautsprecher is None and teil.name:
                    self.lautsprecher = teil.key
        if self.lautsprecher is not None or self.klingel_schalter is not None or self.funk_messer is not None:
            # Nur um zu wissen, wie laut das Gerät gerade ist, ob es noch klingelt und wie gut sein WLAN ist. Alles andere wird nicht beachtet
            self.cli.subscribe_states(self.zustand)
        # Zum Nachvollziehen: Legt das Gerät von sich aus auf, steht das im Protokoll
        try:
            self.cli._get_connection().add_message_callback(  # noqa: SLF001
                lambda m: log(f"Das Gerät beendet die Verbindung von sich aus (Grund {m.reason})."), (DisconnectRequest,))
        except Exception as e:  # noqa: BLE001
            log("Mitlesen des Auflegens geht nicht:", type(e).__name__)
        self.anmeldung = asyncio.create_task(self.anmelden())

    def zustand(self, s) -> None:
        if isinstance(s, SensorState) and s.key == self.funk_messer and not s.missing_state:
            self.funk = float(s.state)
            self.funk_tief = self.funk if self.funk_tief is None else min(self.funk_tief, self.funk)
            if self.funk_nach_anmelden:     # in welchem WLAN es nach einem Neustart gelandet ist, zeigt sich an der Stärke
                self.funk_nach_anmelden = False
                log(f"WLAN nach dem Anmelden: {self.funk:.0f} dBm{', schwach' if self.funk <= FUNK_SCHWACH else ''}.")
            self.funk_messen(self.funk)
        if isinstance(s, MediaPlayerEntityState) and s.key == self.lautsprecher:
            if s.volume != self.lautstaerke:
                self.lautstaerke = s.volume
                self.geaendert.set()
            # Läuft Musik, ist nur eine Ansage Alfreds Stimme
            self.abspielen(s.state == MediaPlayerState.ANNOUNCING or (s.state == MediaPlayerState.PLAYING and not self.musik))
            if self.musik and s.state == MediaPlayerState.PLAYING:
                self.musik_lief = True
            # Die Musik ist zu Ende (der Sender ist weg, die Taste am Gerät): Alfred soll wissen, dass keine mehr läuft
            if self.musik and self.musik_lief and s.state == MediaPlayerState.IDLE:
                # Hörte das Gerät auf, bevor vom Sender Ton kam, war es nur Stille: Dann soll Alfred das sagen
                if self.ablage.radio_ton != self.ablage.radio_name:
                    self.musik_fehler = self.musik
                log("Die Musik ist zu Ende." if not self.musik_fehler else "Vom Sender kam kein Ton.")
                self.musik, self.ablage.radio_name = "", ""
                self.geaendert.set()
        # Das Klingeln ist vorbei („Stopp“, die Taste oder nach 15 Minuten): Jetzt sagt Alfred, wofür es war
        if isinstance(s, SwitchState) and s.key == self.klingel_schalter and not s.state and self.klingelt:
            nummern, self.klingelt = self.klingelt, []
            asyncio.get_running_loop().create_task(self.ansagen(nummern))

    # ── Musik ────────────────────────────────────────────────────────
    def musik_annehmen(self, m: dict) -> None:
        """Musik an oder aus, wie Alfred es sagt (worker/src/musik.ts). An erst, wenn Alfred fertig gesprochen hat: Sonst liefe die
        Musik über seine Antwort."""
        url, name = str(m.get("url") or ""), str(m.get("name") or "Musik")[:80]
        if not m.get("aus") and not url.startswith(("http://", "https://")):
            return                          # nur Adressen aus dem Netz
        if self.musik_aufgabe is not None and not self.musik_aufgabe.done():
            self.musik_aufgabe.cancel()
        self.musik_aufgabe = asyncio.create_task(self.musik_wechseln("", "") if m.get("aus") else self.musik_wechseln(url, name))

    def redet(self) -> bool:
        """Ist Alfred gerade dran: ein Gespräch läuft, oder er spricht oder fängt gleich an?"""
        return self.spricht or time.monotonic() < self.sprechen_bis or (self.lauf_aufgabe is not None and not self.lauf_aufgabe.done())

    async def musik_wechseln(self, url: str, name: str) -> None:
        """Einen Sender spielen (`url`) oder die Musik ausmachen (leer). Aus geht sie sofort: Das Gerät spielt Alfreds Stimme und
        die Musik auf zwei getrennten Wegen, ein Stopp ohne `announcement` trifft nur die Musik."""
        if url:
            bis = time.monotonic() + MUSIK_WARTEN
            while self.redet() and time.monotonic() < bis:
                await asyncio.sleep(0.3)
            await asyncio.sleep(0.5)
        if self.lautsprecher is None or self.lage != "bereit":
            log("Musik: Das Gerät ist gerade nicht bereit.")
            return
        sender = ""
        try:
            if url:
                sender = self.ablage.radio(url)
                self.cli.media_player_command(self.lautsprecher, media_url=f"{self.basis}/ton/{sender}", announcement=False)
            else:
                self.cli.media_player_command(self.lautsprecher, command=MediaPlayerCommand.STOP)
        except Exception as e:  # noqa: BLE001
            log("Musik ließ sich nicht stellen:", type(e).__name__)
            return
        if not url:
            self.ablage.radio_name = ""     # die Adresse gilt nicht mehr
        self.musik, self.musik_seit, self.musik_lief = name, time.monotonic(), False
        log(f"Musik: {name}." if url else "Musik aus.")
        self.geaendert.set()
        if not url:
            return
        # Spielt das Gerät nach einer Weile nicht, kam der Sender nicht an. Dann soll Alfred das sagen, statt dass Kim wartet
        await asyncio.sleep(MUSIK_ANLAUF)
        if self.musik == name and not (self.musik_lief and self.ablage.radio_ton == sender) and not self.ablage.radio_spielt(sender):
            log(f"Musik: Das Gerät spielt {name} nicht.")
            self.musik, self.musik_fehler, self.ablage.radio_name = "", name, ""
            try:
                self.cli.media_player_command(self.lautsprecher, command=MediaPlayerCommand.STOP)
            except Exception:  # noqa: BLE001
                pass
            self.geaendert.set()

    def gleich_sprechen(self) -> None:
        """Gleich spielt das Gerät, was Alfred sagt: eine Antwort oder eine Ansage."""
        self.sprechen_bis = time.monotonic() + SPRECHEN_ANLAUF

    def spricht_noch(self, sekunden: float) -> None:
        """So lange dauert der Rest von dem, was Alfred sagt. Läuft Musik, meldet das Gerät seine Stimme nicht immer: Ohne diese
        Grenze wartete ein neuer Sender die ganzen SPRECHEN_ANLAUF ab."""
        self.sprechen_bis = min(self.sprechen_bis, time.monotonic() + sekunden + SPRECHEN_LUFT)

    def abspielen(self, spielt: bool) -> None:
        """Das Gerät meldet, ob es etwas abspielt: Dann redet die Figur
        auf dem Brett mit. Alfreds Stimme ist es nur, wenn die Brücke ihm eben etwas zu sagen gegeben hat: Der Ton zum
        Weckwort und das Klingeln kommen aus demselben Lautsprecher. Das Gerät meldet „fertig“, sobald der Ton aus der Leitung
        ist. Was dann noch im Lautsprecher steckt, hängt das Brett selbst an."""
        if spielt and not self.spricht and time.monotonic() < self.sprechen_bis and not self.klingelt:
            self.spricht, self.sprechen_bis = True, 0.0
            self.geaendert.set()
        elif not spielt and self.spricht:
            self.spricht = False
            self.geaendert.set()

    def funk_text(self) -> str:
        """Wie gut das WLAN am Gerät ist, für die Zeile zu jeder Antwort (sonst stocken Antworten mitten im Wort).
        Unter etwa -75 dBm reicht es für Ton, der gleichmäßig ankommen muss, oft nicht mehr."""
        if self.funk is None:
            return ""
        tief, self.funk_tief = self.funk_tief, self.funk
        text = f", WLAN {self.funk:.0f} dBm"
        if tief is not None and tief <= self.funk - 5:
            text += f" (zwischendurch {tief:.0f})"
        return text + (", schwach" if min(self.funk, tief if tief is not None else self.funk) <= -75 else "")

    def lautstaerke_stellen(self, wunsch: str) -> None:
        """Den Regler am Gerät stellen. Was Kim gesagt hat, steht nicht im Protokoll, nur von wo nach wo."""
        neu = neue_lautstaerke(self.lautstaerke, wunsch)
        if neu is None or self.lautsprecher is None:
            log("Lautstärke: Das Gerät hat keinen Regler, den die Brücke stellen kann." if neu is not None else "Lautstärke: unbekannter Wunsch.")
            return
        try:
            self.cli.media_player_command(self.lautsprecher, volume=neu)
        except Exception as e:  # noqa: BLE001
            log("Lautstärke ließ sich nicht stellen:", type(e).__name__)
            return
        alt = "?" if self.lautstaerke is None else f"{round(self.lautstaerke * 100)}"
        log(f"Lautstärke {alt} → {round(neu * 100)} %.")
        self.lautstaerke = neu
        self.geaendert.set()

    async def getrennt(self, erwartet: bool) -> None:
        if self.lage != "aus":
            log("Verbindung beendet,", "angekündigt." if erwartet else "ohne Ankündigung.")
        for aufgabe in (self.anmeldung, self.lauf_aufgabe):
            if aufgabe and not aufgabe.done():
                aufgabe.cancel()
        self.abmelden = self.mitlesen_ende = None
        self.laut_bis = self.nachfrage_bis = self.ansage_ende = self.sprechen_bis = 0.0
        self.klingelt, self.ansage_schlange, self.spricht = [], [], False        # was noch angesagt werden sollte, steht ohnehin in Telegram
        self.weg_seit = self.weg_seit or time.monotonic()
        if self.weckwort_gefragt and time.monotonic() - self.weckwort_gefragt < 30 and not self.weckwort_gesperrt:
            self.weckwort_gesperrt = True       # Vorsicht: Ein älterer Stand des Geräts ist bei dieser Frage neu gestartet
            log("Kurz nach der Frage nach den Weckwörtern war das Gerät weg. Die Brücke fragt erst nach ihrem nächsten Start wieder.")
        if self.lage != "aus":
            self.setze("getrennt")

    async def fehlversuch(self, e: Exception) -> None:
        if "Encryption" in type(e).__name__:
            self.setze("schluessel")
        elif self.lage != "aus":
            self.setze("getrennt")

    def meldung(self, m) -> None:
        """Fehlermeldungen des Geräts mitlesen: Daran ist zu sehen, ob es schon eine andere Gegenstelle für Sprache hat.
        Das Gerät meldet dann, wer die Gegenstelle ist und wer es gerade versucht hat. Nur wenn die Brücke selbst
        abgewiesen wurde, ist der Platz vergeben. Wird ein anderes Programm abgewiesen, hat die Brücke ihn."""
        text = re.sub(r"\x1b\[[0-9;]*m", "", m.message.decode(errors="replace"))
        if time.monotonic() < self.laut_bis:
            zeile = " ".join(text.split())
            # Nie den Wortlaut: Was verstanden und was geantwortet wurde, schreibt das Gerät selbst in seine Meldungen
            klein = zeile.lower()
            if zeile and not re.search(r"Speech recognised as|Response: |Response URL|Event Type|\[text_sensor|\[text:", zeile) \
                    and not any(w in klein for w in self.wortlaut):
                log("Gerät:", re.sub(r"/ton/[\w-]+", "/ton/…", zeile)[:230])
        if "esp32.crash" in text:            # nach einem Absturz sagt das Gerät beim nächsten Mitlesen, wo es passiert ist
            for name, muster in (("grund", r"Reason: ([^\n]+)"), ("stelle", r"PC:\s+(0x[0-9A-Fa-f]+)")):
                fund = re.search(muster, text)
                if fund:
                    self.absturz[name] = fund.group(1).strip()
            return
        if "Multiple API Clients" not in text:
            return
        hat = re.search(r"Current client: ([^\n]+)", text)
        will = re.search(r"New client: ([^\n]+)", text)
        hat, will = (hat.group(1).strip() if hat else ""), (will.group(1).strip() if will else "")
        if hat.startswith(self.ich + " (") and not will.startswith(self.ich + " ("):
            return
        self.belegt_von = hat or "ein anderes Programm"

    async def anmelden(self) -> None:
        """Gegenstelle für Sprache werden. Ist der Platz vergeben, sagt das Gerät das in einer Fehlermeldung."""
        while True:
            self.belegt_von = None
            self.mitlesen_ende = self.cli.subscribe_logs(self.meldung, log_level=LogLevel.LOG_LEVEL_ERROR)
            await asyncio.sleep(0.5)
            self.abmelden = self.cli.subscribe_voice_assistant(handle_start=self.start, handle_stop=self.stop, handle_audio=self.ton_kommt)
            await asyncio.sleep(3)
            self.mitlesen_aus()             # mitgelesen wird nur für diesen Moment, danach hat das Gerät wieder Ruhe
            if self.weg_seit:
                dauer = time.monotonic() - self.weg_seit
                log(f"Wieder verbunden nach {dauer:.0f} s.")
                self.vorfall("weg", um=self.weg_seit_uhr(), sekunden=round(dauer))
                self.weg_seit = 0.0
            if self.absturz:
                log(f"Das Gerät meldet einen Absturz vor seinem letzten Start: {self.absturz.get('grund', '?')}, Stelle {self.absturz.get('stelle', '?')}.")
                # Dieselbe Meldung kommt bei jedem Anmelden wieder, bis das Gerät einmal ohne Strom war: nur einmal als Vorfall
                kennung = f"{self.absturz.get('grund', '')}|{self.absturz.get('stelle', '')}"
                if kennung not in self.abstuerze:
                    self.abstuerze.add(kennung)
                    self.vorfall("absturz", grund=str(self.absturz.get("grund", ""))[:60])
                self.absturz = {}
            if self.belegt_von is None:
                self.setze("bereit")
                self.am_geraet.clear()          # nach einem Neustart kennt das Gerät die Timer nicht mehr
                self.timer_zeigen()
                if UHR_STELLEN:
                    await self.uhr_stellen()
                if WECKWORT and not self.weckwort_gesperrt:
                    await self.weckwort_stellen()
                return
            self.abmelden()
            self.abmelden = None
            self.setze("belegt", self.belegt_von)
            await asyncio.sleep(NOCHMAL)

    def mitlesen_an(self, sekunden: float) -> None:
        """Zum Nachsehen: für eine Weile ins Protokoll schreiben, was das Gerät meldet (nur mit SATELLIT_MITLESEN)."""
        if MITLESEN not in ("info", "debug"):
            return
        self.laut_bis = max(self.laut_bis, time.monotonic() + sekunden)
        if self.mitlesen_ende is None:
            stufe = LogLevel.LOG_LEVEL_DEBUG if MITLESEN == "debug" else LogLevel.LOG_LEVEL_INFO
            self.mitlesen_ende = self.cli.subscribe_logs(self.meldung, log_level=stufe)
        if self.laut_aufgabe is None or self.laut_aufgabe.done():
            self.laut_aufgabe = asyncio.create_task(self.mitlesen_spaeter_aus())

    async def mitlesen_spaeter_aus(self) -> None:
        while time.monotonic() < self.laut_bis:
            await asyncio.sleep(1)
        if self.lage == "bereit":
            self.mitlesen_aus()

    def mitlesen_aus(self) -> None:
        """Dem Gerät sagen, dass es keine Meldungen mehr schicken soll."""
        if self.mitlesen_ende:
            self.mitlesen_ende()
            self.mitlesen_ende = None
        self.cli.subscribe_logs(lambda _m: None, log_level=LogLevel.LOG_LEVEL_NONE)()

    async def weckwort_stellen(self) -> None:
        """Das Weckwort wählt die Gegenstelle des Geräts aus den Wörtern, die in seiner Firmware stecken.
        Gestellt wird nur ein Wort, das das Gerät kennt: Mit einem unbekannten wäre es taub."""
        self.weckwort_gefragt = time.monotonic()
        try:
            lage = await self.cli.get_voice_assistant_configuration(10)
        except Exception as e:  # noqa: BLE001
            log("Die Weckwörter des Geräts ließen sich nicht lesen:", type(e).__name__)
            return
        kennt = {w.id: w.wake_word for w in lage.available_wake_words}
        aktiv = list(lage.active_wake_words)
        wunsch = [w for w in WECKWORT if w in kennt][: max(1, lage.max_active_wake_words)]
        if not wunsch:
            log(f"Das Gerät kennt das gewünschte Weckwort noch nicht ({', '.join(WECKWORT)}). "
                f"Es kennt: {', '.join(kennt.values()) or 'keines'}. Es bleibt bei: {', '.join(kennt.get(i, i) for i in aktiv) or 'keinem'}.")
        elif set(wunsch) != set(aktiv):
            await self.cli.set_voice_assistant_configuration(wunsch)
            aktiv = wunsch
            log(f"Weckwort gestellt: {', '.join(kennt[i] for i in aktiv)}.")
        self.weckworte = [kennt.get(i, i) for i in aktiv]
        self.geaendert.set()

    async def uhr_stellen(self) -> None:
        """Manche Geräte kennen die Zeitzone nicht von selbst und haben dafür einen Dienst. Alfred stellt sie, sobald das Gerät auf ihn hört."""
        dienst = self.dienste.get("set_time_zone")
        zone = zeitzone_posix(os.environ.get("TZ", ""))
        if not dienst or not zone or [a.name for a in dienst.args] != ["posix_time_zone"]:
            return
        try:
            await self.cli.execute_service(dienst, {"posix_time_zone": zone})
        except Exception as e:  # noqa: BLE001
            log("Die Uhr des Geräts ließ sich nicht stellen:", type(e).__name__)

    # ── Ein Satz ──────────────────────────────────────────────────────────────
    def melde(self, was: E, daten: dict[str, str] | None = None) -> None:
        try:
            self.cli.send_voice_assistant_event(was, daten)
        except Exception as e:  # noqa: BLE001
            log("Meldung an das Gerät ging nicht hinaus:", type(e).__name__)

    async def start(self, gespraech: str, flags: int, _ton_einstellung, _weckwort: str | None) -> int | None:
        if flags & VoiceAssistantCommandFlag.USE_WAKE_WORD:
            log("Das Gerät möchte, dass Alfred auf das Weckwort hört. Das kann die Brücke nicht: Das Weckwort muss am Gerät laufen.")
            return None
        if self.lauf and self.lauf_aufgabe and not self.lauf_aufgabe.done():
            self.lauf.stumm = True
            self.lauf_aufgabe.cancel()
        # Kommt der Start kurz nach einer Antwort, bei der das Gespräch offen blieb, hat niemand das Weckwort gesagt:
        # Das Gerät hört von selbst weiter zu
        nachfrage, self.nachfrage_bis = time.monotonic() < self.nachfrage_bis, 0.0
        if getattr(self, "netz", None):     # Alfred Bescheid sagen: Das Modell lädt schon, während noch gesprochen wird
            self.wach_aufgabe = asyncio.create_task(self.wach())
        self.mitlesen_an(60)
        self.lauf = Lauf(self, gespraech, nachfrage)
        self.lauf_aufgabe = asyncio.create_task(self.lauf.laufen())
        return 0                            # 0: Der Ton kommt über dieselbe Verbindung

    async def stop(self, abbruch: bool) -> None:
        if not self.lauf:
            return
        if abbruch and self.lauf_aufgabe and not self.lauf_aufgabe.done():
            log("Das Gerät hat das Zuhören abgebrochen.")
            self.lauf_aufgabe.cancel()
        else:
            self.lauf.schluss()

    async def ton_kommt(self, daten: bytes, _zweiter_kanal: bytes | None = None) -> None:
        """Ein Stück Ton vom Gerät. Manche Geräte schicken einen zweiten Kanal mit, gebraucht wird nur der erste."""
        if self.lauf:
            self.lauf.ton(daten)

    async def fragen(self, wav: bytes, nachfrage: bool = False) -> dict:
        """Den Satz an Alfred geben. Zurück kommt, was er verstanden hat und was er sagt, als Text und als Ton."""
        async with self.netz.post(f"{ALFRED}/api/satellit/sprache", data=wav, headers={"content-type": "audio/wav", **OHNE_WECKWORT[nachfrage]},
                                  timeout=aiohttp.ClientTimeout(total=90)) as a:
            inhalt = await a.json(content_type=None)
            if a.status != 200:
                raise RuntimeError(str((inhalt or {}).get("fehler") or f"Alfred sagt {a.status}"))
            return inhalt

    async def wach(self) -> None:
        try:
            async with self.netz.post(f"{ALFRED}/api/satellit/wach", json={}, timeout=aiohttp.ClientTimeout(total=5)) as a:
                await a.read()
        except Exception:  # noqa: BLE001   nur eine Hilfe, ohne sie dauert die erste Antwort länger
            pass

    def mithoeren(self, kennung: str, nr: int, pcm: bytes) -> None:
        """Ein Stück des Satzes schon an Alfred geben, während noch gesprochen wird. Klappt das nicht, hört er den Satz am Ende im Ganzen an."""
        async def schicken() -> None:
            try:
                async with self.netz.post(f"{ALFRED}/api/satellit/stueck", data=ton.wav16(pcm), timeout=aiohttp.ClientTimeout(total=5),
                                          headers={"content-type": "audio/wav", "x-satz": kennung, "x-stueck": str(nr)}) as a:
                    await a.read()
            except Exception:  # noqa: BLE001   nur eine Abkürzung
                pass
        if getattr(self, "netz", None):
            self.unterwegs = [*(x for x in getattr(self, "unterwegs", []) if not x.done()), asyncio.create_task(schicken())]

    async def fragen_strom(self, wav: bytes, nachfrage: bool = False, schon: tuple[str, int] | None = None):
        """Den Satz an Alfred geben und die Antwort Stück für Stück bekommen: erst was er verstanden hat, dann jeden Satz mit seinem Ton.
        `schon`: Kennung und Zahl der Stücke, die er davon schon hat (mithoeren). Antwortet Alfred noch im Ganzen (ältere Fassung), kommt
        genau ein Stück mit `ganz`."""
        if schon and getattr(self, "unterwegs", []):
            await asyncio.wait(self.unterwegs, timeout=1)       # das letzte Stück muss vor der Frage da sein
        voraus = {"x-satz": schon[0], "x-stueck": str(schon[1])} if schon else {}
        async with self.netz.post(f"{ALFRED}/api/satellit/sprache", data=wav, headers={"content-type": "audio/wav", "accept": "application/x-ndjson", **OHNE_WECKWORT[nachfrage], **voraus},
                                  timeout=aiohttp.ClientTimeout(total=120)) as a:
            if a.status != 200 or "ndjson" not in a.headers.get("content-type", ""):
                inhalt = await a.json(content_type=None)
                if a.status != 200:
                    raise RuntimeError(str((inhalt or {}).get("fehler") or f"Alfred sagt {a.status}"))
                yield {"ganz": inhalt}
                return
            rest = b""                      # eine Zeile je Stück. Ein Satz mit Ton ist länger, als die Bibliothek am Stück liest
            async for teil in a.content.iter_any():
                rest += teil
                while b"\n" in rest:
                    zeile, rest = rest.split(b"\n", 1)
                    if zeile.strip():
                        yield json.loads(zeile)
            if rest.strip():
                yield json.loads(rest)

    def tondatei(self, wav: bytes) -> str:
        daten, endung, inhaltsart = ton.fuers_geraet(wav, *self.format)
        return f"{self.basis}/ton/{self.ablage.legen(daten, endung, inhaltsart)}"


async def main() -> None:
    logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(name)s %(message)s", datefmt="%Y-%m-%dT%H:%M:%S")
    ende = asyncio.Event()
    for zeichen in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(zeichen, ende.set)
    if not GERAET:
        log("Kein Sprachgerät eingetragen. Trag seine Adresse als SATELLIT_GERAET in ~/.config/alfred/env ein.")
        await ende.wait()
        return
    schluessel = None
    if os.path.isfile(SCHLUESSEL_DATEI):
        with open(SCHLUESSEL_DATEI, encoding="ascii") as f:
            schluessel = f.read().strip() or None
    b = Bruecke(schluessel)
    haus = TUER or eigene_adresse(GERAET)
    laeufer = web.AppRunner(b.ablage.seite(), access_log=None)
    await laeufer.setup()
    await web.TCPSite(laeufer, haus, PORT).start()
    b.basis = f"http://{haus}:{PORT}"
    schluessel = os.environ.get("ALFRED_SCHLUESSEL", "")
    b.netz = aiohttp.ClientSession(headers={"x-alfred-schluessel": schluessel} if schluessel else None)
    log(f"Brücke zum Sprachgerät {GERAET} (Fassung {FASSUNG}). Antworten holt es unter {b.basis} ab.")
    melder = asyncio.create_task(b.stand_melden())
    lauscher = asyncio.create_task(b.neues_abwarten())
    wieder = ReconnectLogic(client=b.cli, on_connect=b.verbunden, on_disconnect=b.getrennt, on_connect_error=b.fehlversuch)
    await wieder.start()
    await ende.wait()

    b.setze("aus")
    melder.cancel()
    lauscher.cancel()
    for aufgabe in b.wecker_aufgaben.values():
        aufgabe.cancel()
    await b.einmal_melden()
    await wieder.stop()
    if b.abmelden:
        try:
            b.abmelden()
        except Exception:  # noqa: BLE001
            pass
    try:
        await asyncio.wait_for(b.cli.disconnect(force=True), 5)
    except Exception:  # noqa: BLE001
        pass
    await laeufer.cleanup()
    await b.netz.close()


if __name__ == "__main__":
    asyncio.run(main())
