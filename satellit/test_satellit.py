"""Prüft die Brücke ohne Gerät und ohne Alfred: Sprechpausen, Tonformate, die Ablage und den Ablauf eines Satzes.
Aufruf im Abbild: python -m unittest -v test_satellit"""
import asyncio
import base64
import io
import math
import struct
import time
import unittest
import wave

import soundfile

import satellit
import ton
from sprechpause import ANFANG, ENDE, LANG, NICHTS, Sprechpause, Stuecke

STUECK = 0.032      # so lang ist ein Stück Ton, das geprüft wird


def folge(pause: Sprechpause, *abschnitte: tuple[float, float]) -> list[tuple[float, str]]:
    """Spielt Abschnitte (Sekunden, Wahrscheinlichkeit für Sprache) durch und sammelt, was die Sprechpause meldet."""
    gemeldet = []
    for sekunden, wahrscheinlich in abschnitte:
        for _ in range(round(sekunden / STUECK)):
            was = pause.weiter(STUECK, wahrscheinlich)
            if was:
                gemeldet.append((round(pause.zeit, 1), was))
    return gemeldet


def sinus(rate: int, sekunden: float) -> bytes:
    aus = io.BytesIO()
    with wave.open(aus, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", int(12000 * math.sin(2 * math.pi * 440 * i / rate))) for i in range(int(rate * sekunden))))
    return aus.getvalue()


class LautstaerkeTest(unittest.TestCase):
    def test_schritte_und_grenzen(self):
        self.assertEqual(satellit.neue_lautstaerke(0.5, "leiser"), 0.4)
        self.assertEqual(satellit.neue_lautstaerke(0.5, "viel lauter"), 0.8)
        self.assertEqual(satellit.neue_lautstaerke(0.95, "lauter"), 1.0)
        self.assertEqual(satellit.neue_lautstaerke(0.1, "viel leiser"), 0.0)
        self.assertEqual(satellit.neue_lautstaerke(0.3, "am lautesten"), 1.0)
        self.assertEqual(satellit.neue_lautstaerke(None, "leiser"), 0.4)       # Stand unbekannt: von der Mitte aus
        self.assertEqual(satellit.neue_lautstaerke(0.43, "lauter"), 0.5)       # am Gerät zwischen zwei Stufen gestellt: zurück aufs Raster
        self.assertIsNone(satellit.neue_lautstaerke(0.5, "Musik aus"))

    def test_gleich_auf_eine_stufe(self):
        self.assertEqual(satellit.neue_lautstaerke(0.2, "stufe 7"), 0.7)
        self.assertEqual(satellit.neue_lautstaerke(None, "stufe 0"), 0.0)
        self.assertEqual(satellit.neue_lautstaerke(0.2, "stufe 12"), 1.0)
        self.assertIsNone(satellit.neue_lautstaerke(0.2, "stufe -1"))
        self.assertIsNone(satellit.neue_lautstaerke(0.2, "stufe sieben"))


class SprechpauseTest(unittest.TestCase):
    def test_satz_mit_anfang_und_ende(self):
        self.assertEqual(folge(Sprechpause(), (0.5, 0.0), (1.5, 0.9), (2.0, 0.0)), [(0.7, ANFANG), (3.0, ENDE)])

    def test_niemand_spricht(self):
        self.assertEqual(folge(Sprechpause(), (12.0, 0.1)), [(8.0, NICHTS)])

    def test_ein_knacken_ist_kein_satz(self):
        self.assertEqual(folge(Sprechpause(), (1.0, 0.0), (0.1, 0.9), (1.0, 0.0), (0.1, 0.9), (9.0, 0.0)), [(8.0, NICHTS)])

    def test_denkpause_beendet_den_satz_nicht(self):
        gemeldet = folge(Sprechpause(), (1.0, 0.9), (0.7, 0.0), (1.0, 0.9), (1.5, 0.0))
        self.assertEqual([was for _, was in gemeldet], [ANFANG, ENDE])
        self.assertGreater(gemeldet[1][0], 3.6)

    def test_sehr_langer_satz(self):
        gemeldet = folge(Sprechpause(), (30.0, 0.9))
        self.assertEqual([was for _, was in gemeldet], [ANFANG, LANG])
        self.assertLess(gemeldet[1][0], 15.3)

    def test_danach_ist_schluss(self):
        pause = Sprechpause()
        folge(pause, (1.0, 0.9), (1.5, 0.0))
        self.assertEqual(folge(pause, (3.0, 0.9)), [])


class StueckeTest(unittest.TestCase):
    """Der Satz kommt an seinen Sprechpausen schon in Stücken zu Alfred."""

    def folge(self, *abschnitte: tuple[float, bool]) -> tuple[list, Stuecke]:
        s, bis, aus = Stuecke(), 0, []
        for sekunden, laut in abschnitte:
            for _ in range(round(sekunden / STUECK)):
                bis += 1024
                fertig = s.weiter(STUECK, laut, bis)
                if fertig:
                    aus.append((fertig[0], round(fertig[1] / 32000, 1), round(fertig[2] / 32000, 1)))
        return aus, s

    def test_jede_pause_gibt_ein_stueck(self):
        aus, s = self.folge((1.0, False), (2.0, True), (0.6, False), (1.5, True), (1.0, False))
        self.assertEqual(aus, [(1, 0.7, 3.5), (2, 3.3, 5.6)])      # die Stille davor bleibt weg, 0,3 s vor dem ersten Laut nicht
        self.assertFalse(s.offen)

    def test_kurze_luft_holen_trennt_nicht(self):
        aus, _ = self.folge((1.0, True), (0.3, False), (1.0, True), (1.0, False))
        self.assertEqual([x[0] for x in aus], [1])

    def test_ein_kurzer_rest_kommt_mit_dem_stueck_davor_noch_einmal(self):
        aus, s = self.folge((1.5, True), (0.6, False), (0.4, True), (1.0, False))
        self.assertEqual([x[0] for x in aus], [1, 1])
        self.assertEqual(aus[1][1], 0.0)
        self.assertFalse(s.offen)

    def test_ein_kurzer_satz_ist_ein_stueck(self):
        self.assertEqual([x[0] for x in self.folge((0.4, True), (1.0, False))[0]], [1])

    def test_bricht_es_mitten_im_wort_ab_fehlt_etwas(self):
        self.assertTrue(self.folge((1.5, True), (0.6, False), (1.0, True))[1].offen)


class TonTest(unittest.TestCase):
    def test_stimme_wird_flac_fuers_geraet(self):
        daten, endung, inhaltsart = ton.fuers_geraet(sinus(22050, 1.0), "flac", 48000, 1)
        self.assertEqual((endung, inhaltsart), ("flac", "audio/flac"))
        self.assertEqual(daten[:4], b"fLaC")
        info = soundfile.info(io.BytesIO(daten))
        self.assertEqual((info.samplerate, info.channels, info.subtype), (48000, 1, "PCM_16"))
        self.assertAlmostEqual(info.frames / 48000, 1.0, delta=0.01)

    def test_wav_und_zwei_kanaele(self):
        daten, endung, _ = ton.fuers_geraet(sinus(22050, 0.5), "wav", 16000, 2)
        info = soundfile.info(io.BytesIO(daten))
        self.assertEqual((endung, info.samplerate, info.channels), ("wav", 16000, 2))

    def test_unbekanntes_format_wird_flac(self):
        self.assertEqual(ton.fuers_geraet(sinus(48000, 0.2), "mp3", 48000, 1)[1], "flac")

    def test_ton_vom_geraet_als_wav(self):
        with wave.open(io.BytesIO(ton.wav16(b"\x01\x00" * 16000)), "rb") as w:
            self.assertEqual((w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()), (16000, 1, 2, 16000))

    def test_ablage_vergisst(self):
        ablage = ton.Ablage(dauer=60, hoechstens=3)
        namen = [ablage.legen(bytes([i]), "flac", "audio/flac") for i in range(5)]
        self.assertEqual(len(set(namen)), 5)
        self.assertEqual(list(ablage.dateien), namen[-3:])
        self.assertTrue(all(len(n) > 24 and n.endswith(".flac") for n in namen))
        kurz = ton.Ablage(dauer=-1)
        kurz.legen(b"x", "flac", "audio/flac")
        kurz._aufraeumen()
        self.assertEqual(kurz.dateien, {})


class ZeitzoneTest(unittest.TestCase):
    def test_berlin(self):
        self.assertEqual(satellit.zeitzone_posix("Europe/Berlin"), "CET-1CEST,M3.5.0,M10.5.0/3")

    def test_unsinn(self):
        self.assertEqual(satellit.zeitzone_posix("../../etc/passwd"), "")
        self.assertEqual(satellit.zeitzone_posix(""), "")
        self.assertEqual(satellit.zeitzone_posix("Nirgendwo/Stadt"), "")


class Klingelgeraet:
    """Statt des Geräts: schreibt mit, was die Brücke ihm über Timer sagt."""

    def __init__(self):
        self.timer: list[tuple[str, str]] = []

    def send_voice_assistant_timer_event(self, art, nr, _name, _gesamt, _rest, _aktiv):
        self.timer.append((art.name.rsplit("_", 1)[-1].lower(), nr))


class WeckerTest(unittest.IsolatedAsyncioTestCase):
    def bruecke(self) -> satellit.Bruecke:
        b = satellit.Bruecke(None)
        b.cli = Klingelgeraet()
        b.lage, b.klingel_schalter = "bereit", 7
        b.angesagt = []

        async def ansagen(nummern):
            b.angesagt += nummern
        b.ansagen = ansagen
        return b

    def test_liste_von_alfred(self):
        jetzt = 1_000_000.0
        liste = [{"id": 1, "art": "timer", "um": jetzt + 60, "gesamt": 60}, {"id": "2", "art": "wecker", "um": jetzt + 3600},
                 {"id": 3, "um": jetzt - 600}, {"art": "timer"}, "Unsinn"]
        self.assertEqual(satellit.wecker_lesen(liste, jetzt), {1: {"art": "timer", "um": jetzt + 60, "gesamt": 60},
                                                               2: {"art": "wecker", "um": jetzt + 3600, "gesamt": 0}})
        self.assertEqual(satellit.wecker_lesen(None, jetzt), {})

    async def test_timer_wird_gezeigt_klingelt_und_danach_sagt_alfred_wofuer(self):
        b = self.bruecke()
        b.wecker_abgleichen(satellit.wecker_lesen([{"id": 5, "art": "timer", "um": time.time() + 1.1, "gesamt": 600}], time.time()))
        self.assertEqual(b.cli.timer, [("started", "5")])
        b.wecker_abgleichen(satellit.wecker_lesen([{"id": 5, "art": "timer", "um": b.wecker[5]["um"], "gesamt": 600}], time.time()))
        self.assertEqual(b.cli.timer, [("started", "5")], "dieselbe Liste noch einmal ändert nichts")
        await asyncio.sleep(1.25)
        self.assertEqual(b.cli.timer, [("started", "5"), ("finished", "5")])
        self.assertEqual((b.geklingelt, b.klingelt), ([5], [5]))
        b.zustand(satellit.SwitchState(key=7, state=True))
        self.assertEqual(b.angesagt, [], "solange es klingelt, sagt Alfred nichts")
        b.zustand(satellit.SwitchState(key=7, state=False))
        await asyncio.sleep(0)
        self.assertEqual((b.angesagt, b.klingelt), ([5], []))
        b.wecker_abgleichen({})                 # Alfred hat das Klingeln vermerkt: Die Liste ist leer
        self.assertEqual(b.cli.timer, [("started", "5"), ("finished", "5")], "ein geklingelter Timer wird nicht noch abgesagt")

    async def test_abgesagt_und_verschoben(self):
        b = self.bruecke()
        b.wecker_abgleichen(satellit.wecker_lesen([{"id": 1, "art": "timer", "um": time.time() + 600, "gesamt": 600},
                                                   {"id": 2, "art": "wecker", "um": time.time() + 3600}], time.time()))
        self.assertEqual(b.cli.timer, [("started", "1")], "ein Wecker zeigt sich nicht am Licht")
        aufgabe = b.wecker_aufgaben[2]
        b.wecker_abgleichen(satellit.wecker_lesen([{"id": 2, "art": "wecker", "um": time.time() + 7200}], time.time()))
        await asyncio.sleep(0)
        self.assertEqual(b.cli.timer, [("started", "1"), ("cancelled", "1")])
        self.assertTrue(aufgabe.cancelled(), "der verschobene Wecker wird neu gestellt")
        self.assertEqual(sorted(b.wecker_aufgaben), [2])
        b.wecker_abgleichen({})
        self.assertEqual(b.wecker_aufgaben, {})

    async def test_ohne_geraet_klingelt_nichts(self):
        b = self.bruecke()
        b.lage = "getrennt"
        b.wecker_abgleichen(satellit.wecker_lesen([{"id": 9, "art": "timer", "um": time.time() + 0.05, "gesamt": 60}], time.time()))
        await asyncio.sleep(0.15)
        self.assertEqual((b.cli.timer, b.geklingelt), ([], []), "Alfred merkt das und schreibt über Telegram")


class MeldungTest(unittest.IsolatedAsyncioTestCase):
    """Das Gerät sagt in einer Fehlermeldung, wer seine Gegenstelle ist und wer abgewiesen wurde."""

    def lesen(self, hat: str, will: str):
        class Nachricht:
            message = (f"\x1b[1;31m[E][voice_assistant:434]: Multiple API Clients attempting to connect to Voice Assistant\n"
                       f"  Current client: {hat}\n  New client: {will}\x1b[0m").encode()
        b = satellit.Bruecke(None)
        b.meldung(Nachricht())
        return b.belegt_von

    async def test_bruecke_wird_abgewiesen(self):
        self.assertEqual(self.lesen("Home Assistant 2026.11.2 (192.0.2.44)", "Alfred (192.0.2.104)"), "Home Assistant 2026.11.2 (192.0.2.44)")

    async def test_jemand_anderes_wird_abgewiesen(self):
        self.assertIsNone(self.lesen("Alfred (192.0.2.104)", "Home Assistant 2026.11.2 (192.0.2.44)"))

    async def test_bruecke_meldet_sich_doppelt(self):
        self.assertEqual(self.lesen("Alfred (192.0.2.104)", "Alfred (192.0.2.104)"), "Alfred (192.0.2.104)")

    async def test_stand_mit_fassung_und_gesagtem(self):
        """Die Brücke meldet ihre Fassung und was sie wirklich angesagt hat. Gemeldetes fällt danach aus der Liste."""
        gesendet = []

        class Antwort:
            status = 200
            async def json(self, content_type=None):
                return {"ok": True}
            async def __aenter__(self):
                return self
            async def __aexit__(self, *a):
                return False

        class Netz:
            def post(self, url, json=None, timeout=None):
                gesendet.append(json)
                return Antwort()
        b = satellit.Bruecke(None)
        b.netz = Netz()
        b.angesagt = ["Die Steuererklärung wartet noch."]
        await b.einmal_melden()
        self.assertIs(gesendet[0]["spricht"], False)
        self.assertEqual(gesendet[0]["angesagt"], ["Die Steuererklärung wartet noch."])
        self.assertEqual(gesendet[0]["fassung"], satellit.FASSUNG)
        self.assertEqual((gesendet[0]["vorfaelle"], gesendet[0]["wlan"], gesendet[0]["weg_seit"]), ([], None, None))
        self.assertEqual(b.angesagt, [])

    async def test_vorfaelle_fuer_alfred(self):
        """Was am Gerät los war, geht mit jeder Meldung an Alfred: Verbindung weg, ein Absturz nur einmal, schwaches WLAN erst
        nach drei Messungen und wieder gut erst über der Schwelle."""
        b = satellit.Bruecke(None)
        b.weg_seit = time.monotonic() - 4
        b.vorfall("weg", um=b.weg_seit_uhr(), sekunden=4)
        for _ in range(2):          # dieselbe Absturzmeldung bei zwei Anmeldungen
            kennung = "Task wdt|0x4037E282"
            if kennung not in b.abstuerze:
                b.abstuerze.add(kennung)
                b.vorfall("absturz", grund="Task wdt")
        for dbm in (-60, -80, -78, -60, -77, -79, -82, -72, -68, -66, -64):
            b.funk_messen(dbm)
        arten = [v["art"] for v in b.vorfaelle]
        self.assertEqual(arten, ["weg", "absturz", "wlan_schwach", "wlan_gut"])
        self.assertEqual(b.vorfaelle[2]["dbm"], -82)
        self.assertEqual((b.vorfaelle[3]["dbm"], b.vorfaelle[3]["tief"]), (-64, -82))
        self.assertLessEqual(abs(b.vorfaelle[0]["um"] - (time.time() - 4)), 1)
        # Älter als einen Tag fällt weg, mehr als 30 auch
        b.vorfaelle[0]["um"] -= satellit.VORFALL_HALTEN + 10
        for _ in range(40):
            b.vorfall("nichts_gesagt")
        self.assertEqual(len(b.vorfaelle), satellit.VORFAELLE)
        self.assertNotIn("weg", [v["art"] for v in b.vorfaelle])

    async def test_alfreds_stimme_aber_nicht_weckton_und_klingeln(self):
        """Die Figur auf dem Brett redet, solange das Gerät abspielt, was Alfred sagt. Der Ton zum Weckwort und das Klingeln kommen
        aus demselben Lautsprecher und zählen nicht."""
        b = satellit.Bruecke(None)
        b.lautsprecher = 5
        spielt = lambda: b.zustand(satellit.MediaPlayerEntityState(key=5, state=satellit.MediaPlayerState.ANNOUNCING, volume=0.5))
        still = lambda: b.zustand(satellit.MediaPlayerEntityState(key=5, state=satellit.MediaPlayerState.IDLE, volume=0.5))
        spielt()
        self.assertFalse(b.spricht, "der Ton zum Weckwort")
        still()
        b.gleich_sprechen()
        b.geaendert.clear()
        spielt()
        self.assertTrue(b.spricht)
        self.assertTrue(b.geaendert.is_set(), "Alfred erfährt es gleich")
        still()
        self.assertFalse(b.spricht)
        spielt()
        self.assertFalse(b.spricht, "danach wieder nur ein Ton des Geräts")
        still()
        b.gleich_sprechen()
        b.klingelt = [3]
        spielt()
        self.assertFalse(b.spricht, "das Klingeln")
        b.klingelt = []
        still()
        b.sprechen_bis = time.monotonic() - 1
        spielt()
        self.assertFalse(b.spricht, "zu lange her, dass die Brücke etwas zu sagen gab")

    async def test_andere_fehler_zaehlen_nicht(self):
        class Nachricht:
            message = b"[E][esp32.crash:329]: *** CRASH DETECTED ON PREVIOUS BOOT ***"
        b = satellit.Bruecke(None)
        b.meldung(Nachricht())
        self.assertIsNone(b.belegt_von)


class ImGanzen:
    """Für Prüfungen des Wegs, bei dem die Antwort erst fertig ans Gerät geht (SATELLIT_SATZWEISE=0)."""

    def setUp(self):
        self._satzweise, satellit.SATZWEISE = satellit.SATZWEISE, False

    def tearDown(self):
        satellit.SATZWEISE = self._satzweise


class GeraetTest(ImGanzen, unittest.IsolatedAsyncioTestCase):
    """So ruft die Bibliothek die Brücke auf, wenn das Gerät etwas schickt."""

    async def test_start_ton_mit_zweitem_kanal_und_stopp(self):
        b = satellit.Bruecke(None)
        b.vad = LautVad()
        gemeldet = []
        b.melde = lambda was, daten=None: gemeldet.append(was.name.replace("VOICE_ASSISTANT_", ""))

        async def fragen(wav, nachfrage=False):
            return LaufTest.GUT
        b.fragen = fragen
        b.basis = "http://192.0.2.1:3095"
        self.assertEqual(await b.start("g9", 0, None, "hey alfred"), 0)
        for _ in range(60):
            await b.ton_kommt(b"\x10\x20" * 320, b"\x00\x00" * 320)     # mit zweitem Kanal
        await b.ton_kommt(b"\x10\x20" * 320)                             # und ohne
        await b.stop(False)
        await asyncio.wait_for(b.lauf_aufgabe, 5)
        self.assertEqual(gemeldet[-2:], ["TTS_END", "RUN_END"])

    async def test_nach_einer_antwort_auf_eine_frage_hoert_das_geraet_weiter_zu(self):
        b = satellit.Bruecke(None)
        b.vad = LautVad()
        gemeldet = []
        b.melde = lambda was, daten=None: gemeldet.append((was.name.replace("VOICE_ASSISTANT_", ""), daten))

        async def fragen(wav, nachfrage=False):
            return {**LaufTest.GUT, "weiter": True}
        b.fragen = fragen
        b.basis = "http://192.0.2.1:3095"
        await b.start("g9", 0, None, "hey alfred")
        for _ in range(60):
            await b.ton_kommt(b"\x10\x20" * 320)
        await b.stop(False)
        await asyncio.wait_for(b.lauf_aufgabe, 5)
        self.assertEqual(dict(gemeldet)["INTENT_END"], {"conversation_id": "g9", "continue_conversation": "1"})
        # Das Gerät fängt von selbst wieder an zu hören, ohne Weckwort. Sagt niemand etwas, endet das still: ohne Fehlermeldung
        gemeldet.clear()
        b.vad = LeiseVad()
        alt, satellit.NACHFRAGE_WARTEN = satellit.NACHFRAGE_WARTEN, 1.0
        try:
            await b.start("g9", 0, None, "hey alfred")       # das Gerät nennt das Weckwort noch einmal mit, obwohl es niemand gesagt hat
            self.assertTrue(b.lauf.nachfrage)
            for _ in range(80):
                await b.ton_kommt(b"\x00\x00" * 320)
            await asyncio.wait_for(b.lauf_aufgabe, 5)
        finally:
            satellit.NACHFRAGE_WARTEN = alt
        self.assertEqual([n for n, _ in gemeldet], ["RUN_START", "STT_START", "STT_VAD_END", "RUN_END"])
        # Und danach gilt wieder: Ohne Weckwort kein Gespräch
        await b.start("g10", 0, None, "hey alfred")
        self.assertFalse(b.lauf.nachfrage)
        b.lauf_aufgabe.cancel()

    async def test_zu_jeder_antwort_steht_das_wlan_im_protokoll(self):
        from aioesphomeapi import SensorState
        b = satellit.Bruecke(None)
        self.assertEqual(b.funk_text(), "")                         # ein Gerät ohne Messwert: nichts dazu
        b.funk_messer = 7
        b.zustand(SensorState(key=8, state=-90.0))                   # ein anderer Messwert zählt nicht
        b.zustand(SensorState(key=7, state=-62.0))
        self.assertEqual(b.funk_text(), ", WLAN -62 dBm")
        b.zustand(SensorState(key=7, state=-79.0))
        b.zustand(SensorState(key=7, state=-64.0))
        self.assertEqual(b.funk_text(), ", WLAN -64 dBm (zwischendurch -79), schwach")
        self.assertEqual(b.funk_text(), ", WLAN -64 dBm")             # der schwächste Wert gilt nur bis zur nächsten Antwort

    async def test_eine_ansage_von_alfred_nur_wenn_das_geraet_frei_ist(self):
        b = satellit.Bruecke(None)
        gespielt = []

        class Cli:
            def media_player_command(self, key, media_url=None, announcement=False):
                gespielt.append((key, announcement))
        b.cli = Cli()
        b.basis = "http://192.0.2.1:3095"
        b.lautsprecher, b.lage = 3, "bereit"
        ansage = {"text": "Die Steuererklärung wartet noch.", "ton": base64.b64encode(sinus(22050, 0.5)).decode()}
        self.assertTrue(b.ansage_spielen(ansage))
        self.assertEqual(gespielt, [(3, True)])
        self.assertEqual(b.angesagt, ["Die Steuererklärung wartet noch."])   # meldet sie Alfred mit dem nächsten Stand
        b.klingelt = [1]                                    # es klingelt gerade: nichts dazwischen
        self.assertFalse(b.ansage_spielen(ansage))
        b.klingelt = []
        b.lage = "getrennt"
        self.assertFalse(b.ansage_spielen(ansage))
        self.assertEqual(len(gespielt), 1)
        self.assertEqual(len(b.angesagt), 1)                # was wegfiel, gilt nicht als gesagt

    async def test_ansagen_kurz_hintereinander_schneiden_sich_nicht_ab(self):
        # Mehrere Feiern kurz hintereinander: Jede neue bricht am Gerät die vorige ab
        b = satellit.Bruecke(None)
        gespielt = []

        class Cli:
            def media_player_command(self, key, media_url=None, announcement=False):
                gespielt.append(time.monotonic())
        b.cli = Cli()
        b.basis = "http://192.0.2.1:3095"
        b.lautsprecher, b.lage = 3, "bereit"
        kurz = lambda text: {"text": text, "ton": base64.b64encode(sinus(22050, 0.3)).decode()}
        alt = satellit.ANSAGE_LUFT, satellit.ANSAGEN_HOECHSTENS
        satellit.ANSAGE_LUFT, satellit.ANSAGEN_HOECHSTENS = 0.05, 2
        try:
            for nr in range(4):
                b.ansage_annehmen(kurz(f"Gut gemacht, Nummer {nr}."))
            self.assertEqual(len(gespielt), 1)                  # die erste gleich, die anderen warten
            self.assertEqual(len(b.ansage_schlange), 2)          # höchstens zwei warten: Nummer 1 fiel weg
            await asyncio.wait_for(b.ansage_aufgabe, 5)
        finally:
            satellit.ANSAGE_LUFT, satellit.ANSAGEN_HOECHSTENS = alt
        self.assertEqual(len(gespielt), 3)
        for vorher, nachher in zip(gespielt, gespielt[1:]):
            self.assertGreaterEqual(nachher - vorher, 0.34)      # erst wenn die vorige zu Ende ist (0,3 s Ton und etwas Luft)
        self.assertEqual(b.angesagt, ["Gut gemacht, Nummer 0.", "Gut gemacht, Nummer 2.", "Gut gemacht, Nummer 3."])

    async def test_nach_dem_weckwort_steht_im_protokoll_was_vom_geraet_kam(self):
        # Ton zum Weckwort, aber kein Licht und keine Antwort. Im Protokoll stand nur „niemand hat etwas gesagt“
        alt = satellit.log
        zeilen = []
        satellit.log = lambda *t: zeilen.append(" ".join(map(str, t)))
        try:
            for ton_kommt, erwartet in ((None, "Das Gerät hat keinen Ton geschickt"),
                                        (b"\x00\x00", "am lautesten -120 dBFS, Stimme höchstens zu 0% sicher, das Gerät hörte nach"),
                                        (b"\x10\x20", "am lautesten -12 dBFS, Stimme höchstens zu 0% sicher, das Gerät hörte nach")):
                b = satellit.Bruecke(None)
                b.vad = LeiseVad()
                b.melde = lambda was, daten=None: None
                await b.start("g9", 0, None, "hey alfred")
                if ton_kommt:
                    for _ in range(10):
                        await b.ton_kommt(ton_kommt * 320)
                    await b.stop(False)
                else:
                    b.lauf.ausgang.set_result(NICHTS)       # statt 45 Sekunden zu warten
                await asyncio.wait_for(b.lauf_aufgabe, 5)
                self.assertIn(erwartet, zeilen[-1])
                self.assertTrue(zeilen[-1].startswith("Weckwort, aber niemand hat etwas gesagt."))
        finally:
            satellit.log = alt

    async def test_kommt_bei_der_nachfrage_kein_ton_ist_bald_schluss(self):
        # Das Gerät wollte nach einer Antwort weiter zuhören, schickte aber 45 s lang keinen Ton. So lange war es taub fürs Weckwort
        b = satellit.Bruecke(None)
        b.vad = LeiseVad()
        gemeldet = []
        b.melde = lambda was, daten=None: gemeldet.append(was.name.replace("VOICE_ASSISTANT_", ""))
        b.nachfrage_bis = time.monotonic() + 60         # ein Gespräch ist offen
        alt = satellit.NACHFRAGE_WARTEN, satellit.SPAETER_TON
        satellit.NACHFRAGE_WARTEN, satellit.SPAETER_TON = 0.3, 0.3
        try:
            await b.start("g9", 0, None, "hey alfred")
            self.assertTrue(b.lauf.nachfrage)
            beginn = time.monotonic()
            await asyncio.wait_for(b.lauf_aufgabe, 5)   # kein einziges Stück Ton
            self.assertLess(time.monotonic() - beginn, 2)
        finally:
            satellit.NACHFRAGE_WARTEN, satellit.SPAETER_TON = alt
        self.assertEqual(gemeldet, ["RUN_START", "STT_START", "STT_VAD_END", "RUN_END"])

    async def test_kommt_bei_der_nachfrage_nur_wenig_ton_ist_auch_bald_schluss(self):
        # Nach der Antwort hörte das Gerät fast eine Minute lang zu, ohne dass eine Nachfrage ankam. Die Sprechpause zählt nur
        # angekommenen Ton: Kommen ein paar Stückchen und dann nichts mehr, wartete sie bis zur Obergrenze von 45 s
        b = satellit.Bruecke(None)
        b.vad = LeiseVad()
        b.melde = lambda was, daten=None: None
        b.nachfrage_bis = time.monotonic() + 60
        alt = satellit.NACHFRAGE_WARTEN, satellit.SPAETER_TON, satellit.log
        zeilen = []
        satellit.NACHFRAGE_WARTEN, satellit.SPAETER_TON = 0.3, 0.3
        satellit.log = lambda *t: zeilen.append(" ".join(map(str, t)))
        try:
            await b.start("g9", 0, None, "hey alfred")
            beginn = time.monotonic()
            for _ in range(3):
                await b.ton_kommt(b"\x00\x00" * 320)    # 0,06 s Ton, dann kommt nichts mehr
            await asyncio.wait_for(b.lauf_aufgabe, 5)
            self.assertLess(time.monotonic() - beginn, 2)
        finally:
            satellit.NACHFRAGE_WARTEN, satellit.SPAETER_TON, satellit.log = alt
        self.assertTrue(zeilen[-1].startswith("Keine Nachfrage, das Gerät wartet wieder auf das Weckwort. 0.1 s Ton in 1 s"), zeilen[-1])

    async def test_ohne_offenes_gespraech_bleibt_es_beim_weckwort(self):
        b = satellit.Bruecke(None)
        b.vad = LautVad()
        gemeldet = []
        b.melde = lambda was, daten=None: gemeldet.append((was.name.replace("VOICE_ASSISTANT_", ""), daten))

        async def fragen(wav, nachfrage=False):
            return LaufTest.GUT                     # eine Notiz oder ein Befehl: kein offenes Gespräch
        b.fragen = fragen
        b.basis = "http://192.0.2.1:3095"
        await b.start("g9", 0, None, "hey alfred")
        for _ in range(60):
            await b.ton_kommt(b"\x10\x20" * 320)
        await b.stop(False)
        await asyncio.wait_for(b.lauf_aufgabe, 5)
        self.assertEqual(dict(gemeldet)["INTENT_END"]["continue_conversation"], "0")

    def test_meldungen_des_geraets_ohne_wortlaut(self):
        zeilen = []
        alt, satellit.log = satellit.log, lambda *teile: zeilen.append(" ".join(str(t) for t in teile))
        try:
            b = satellit.Bruecke.__new__(satellit.Bruecke)
            b.laut_bis, b.absturz, b.ich, b.belegt_von = time.monotonic() + 5, {}, "Alfred", None
            b.wortlaut = ["wann ist der el"]
            from types import SimpleNamespace as N
            b.meldung(N(message=b"\x1b[0;32m[I][main:142]: Wake word ignored: stopping the running voice assistant\x1b[0m"))
            b.meldung(N(message=b"[D][voice_assistant:880]: Speech recognised as: \"geheim\""))
            b.meldung(N(message=b"[D][voice_assistant:943]: Response: \"auch geheim\""))
            b.meldung(N(message=b"[D][main:77]: Got text 'Wann ist der Elternabend?'"))
            b.meldung(N(message=b"[D][text_sensor:64]: 'Letzter Satz': Sending state 'irgendwas'"))
            b.laut_bis = 0.0
            b.meldung(N(message=b"[I][main:1]: danach nichts mehr"))
        finally:
            satellit.log = alt
        self.assertEqual(zeilen, ["Gerät: [I][main:142]: Wake word ignored: stopping the running voice assistant"])

    async def test_weckwort_bei_alfred_geht_nicht(self):
        b = satellit.Bruecke(None)
        self.assertIsNone(await b.start("g9", int(satellit.VoiceAssistantCommandFlag.USE_WAKE_WORD), None, None))


class WeckwortTest(unittest.IsolatedAsyncioTestCase):
    """Die Brücke stellt nur ein Weckwort, das das Gerät kennt."""

    class Geraet:
        def __init__(self, kennt: dict[str, str], aktiv: list[str], hoechstens: int = 1):
            self.kennt, self.aktiv, self.hoechstens, self.gestellt = kennt, aktiv, hoechstens, None

        async def get_voice_assistant_configuration(self, _zeit):
            from types import SimpleNamespace as N
            return N(available_wake_words=[N(id=i, wake_word=w) for i, w in self.kennt.items()], active_wake_words=self.aktiv,
                     max_active_wake_words=self.hoechstens)

        async def set_voice_assistant_configuration(self, woerter):
            self.gestellt = woerter

    async def stellen(self, wunsch: list[str], geraet):
        b = satellit.Bruecke(None)
        b.cli = geraet
        alt, satellit.WECKWORT = satellit.WECKWORT, wunsch
        try:
            await b.weckwort_stellen()
        finally:
            satellit.WECKWORT = alt
        return b.weckworte

    async def test_bekanntes_weckwort_wird_gestellt(self):
        g = self.Geraet({"hey_jarvis": "Hey Jarvis", "hey_alfred": "Hey Alfred"}, ["hey_jarvis"])
        self.assertEqual(await self.stellen(["hey_alfred"], g), ["Hey Alfred"])
        self.assertEqual(g.gestellt, ["hey_alfred"])

    async def test_unbekanntes_weckwort_laesst_alles_wie_es_ist(self):
        g = self.Geraet({"hey_jarvis": "Hey Jarvis", "okay_nabu": "Okay Nabu"}, ["hey_jarvis"])
        self.assertEqual(await self.stellen(["hey_alfred"], g), ["Hey Jarvis"])
        self.assertIsNone(g.gestellt)

    async def test_schon_richtig_gestellt(self):
        g = self.Geraet({"hey_alfred": "Hey Alfred"}, ["hey_alfred"])
        self.assertEqual(await self.stellen(["hey_alfred"], g), ["Hey Alfred"])
        self.assertIsNone(g.gestellt)

    async def test_nicht_mehr_als_das_geraet_kann(self):
        g = self.Geraet({"alfred": "Alfred", "hey_alfred": "Hey Alfred", "hey_jarvis": "Hey Jarvis"}, ["hey_jarvis"], hoechstens=2)
        await self.stellen(["hey_alfred", "alfred", "hey_jarvis"], g)
        self.assertEqual(g.gestellt, ["hey_alfred", "alfred"])


class LeiseVad:
    """Hört nie jemanden sprechen."""
    def reset(self): pass
    def chunk_bytes(self): return 1024
    def __call__(self, _stueck): return 0.0


class LautVad:
    """Statt der echten Spracherkennung im Test: Alles, was nicht still ist, gilt als Sprache."""

    def chunk_bytes(self) -> int:
        return 1024

    def reset(self) -> None:
        pass

    def __call__(self, stueck: bytes) -> float:
        return 1.0 if any(stueck) else 0.0


class Testbruecke:
    def __init__(self, antwort: dict | Exception):
        self.vad, self.antwort, self.meldungen, self.gefragt = LautVad(), antwort, [], []
        self.ablage, self.basis, self.format = ton.Ablage(), "http://192.0.2.1:3095", ("flac", 48000, 1)
        self.nachfrage_bis, self.wortlaut = 0.0, []
        self.satzweise, self.holt_ab, self.ohne_weckwort, self.nicht_abgeholt = True, True, [], 0
        self.sprechen_ab: list[int] = []
        self.vorfaelle: list[str] = []
        self.mitgehoert: list[tuple[int, float]] = []              # Nummer und Länge (Sekunden) der Stücke, die schon vorher bei Alfred waren
        self.schon: list = []

    def mithoeren(self, _kennung: str, nr: int, pcm: bytes) -> None:
        self.mitgehoert.append((nr, round(len(pcm) / 32000, 1)))

    def vorfall(self, art: str, um=None, **_mehr) -> None:
        self.vorfaelle.append(art)

    def funk_text(self) -> str:
        return ""

    def mitlesen_an(self, _sekunden: float) -> None:
        pass

    def spricht_noch(self, sekunden: float) -> None:
        pass

    def gleich_sprechen(self) -> None:
        self.sprechen_ab.append(len(self.meldungen))               # nach wie vielen Meldungen ans Gerät

    def melde(self, was, daten=None):
        self.meldungen.append((was.name.replace("VOICE_ASSISTANT_", ""), daten))

    async def fragen(self, wav: bytes, nachfrage: bool = False) -> dict:
        self.gefragt.append(wav)
        self.ohne_weckwort.append(nachfrage)
        if isinstance(self.antwort, Exception):
            raise self.antwort
        return self.antwort

    async def fragen_strom(self, wav: bytes, nachfrage: bool = False, schon=None):
        """Satzweise: `antwort` ist dann die Liste der Stücke, wie Alfred sie nacheinander schickt."""
        self.gefragt.append(wav)
        self.ohne_weckwort.append(nachfrage)
        self.schon.append(schon)
        for stueck in self.antwort:
            if isinstance(stueck, Exception):
                raise stueck
            self.vor_stueck.append([name for name, _ in self.meldungen])     # was das Gerät bis hierhin schon erfahren hat
            for datei in self.ablage.dateien.values():                       # das Gerät holt die wachsende Datei ab (oder nicht)
                if isinstance(datei[1], ton.Strom):
                    datei[1].abgeholt = self.holt_ab
            yield stueck
            await asyncio.sleep(0)

    vor_stueck: list = []
    tondatei = satellit.Bruecke.tondatei


def toene(lauf: satellit.Lauf, *abschnitte: tuple[float, bool]) -> None:
    for sekunden, laut in abschnitte:
        for _ in range(round(sekunden * 32000 / 640)):          # das Gerät schickt kleine Stücke, die nicht zur Prüfgröße passen
            lauf.ton((b"\x10\x20" if laut else b"\x00\x00") * 320)


class LaufTest(ImGanzen, unittest.IsolatedAsyncioTestCase):
    GUT = {"verstanden": "Was ist heute dran?", "antwort": "Heute sind es zwei Dinge.", "ton": base64.b64encode(sinus(22050, 0.4)).decode()}

    async def lauf(self, bruecke: Testbruecke, *abschnitte: tuple[float, bool]) -> list[str]:
        lauf = satellit.Lauf(bruecke, "g1")
        aufgabe = asyncio.create_task(lauf.laufen())
        await asyncio.sleep(0.1)
        toene(lauf, *abschnitte)
        await asyncio.wait_for(aufgabe, 5)
        return [name for name, _ in bruecke.meldungen]

    async def test_satz_wird_beantwortet(self):
        b = Testbruecke(self.GUT)
        namen = await self.lauf(b, (0.4, False), (1.2, True), (1.5, False))
        self.assertEqual(namen, ["RUN_START", "STT_START", "STT_VAD_START", "STT_VAD_END", "STT_END", "INTENT_START", "INTENT_END",
                                 "TTS_START", "TTS_END", "RUN_END"])
        self.assertEqual(b.sprechen_ab, [namen.index("TTS_END")], "die Brücke weiß, dass gleich Alfreds Stimme kommt")
        daten = dict(b.meldungen)
        self.assertEqual(daten["STT_END"], {"text": "Was ist heute dran?"})
        self.assertEqual(daten["INTENT_END"], {"conversation_id": "g1", "continue_conversation": "0"})
        self.assertEqual(daten["TTS_START"], {"text": "Heute sind es zwei Dinge."})
        self.assertRegex(daten["TTS_END"]["url"], r"^http://192\.0\.2\.1:3095/ton/[\w-]{24}\.flac$")
        name = daten["TTS_END"]["url"].rsplit("/", 1)[1]
        self.assertEqual(b.ablage.dateien[name][1][:4], b"fLaC")
        # Alfred bekommt den ganzen Ton seit dem Weckwort, als WAV mit 16 kHz
        with wave.open(io.BytesIO(b.gefragt[0]), "rb") as w:
            self.assertEqual(w.getframerate(), 16000)
            self.assertAlmostEqual(w.getnframes() / 16000, 2.6, delta=0.2)

    async def test_niemand_sagt_etwas(self):
        b = Testbruecke(self.GUT)
        namen = await self.lauf(b, (9.0, False))
        self.assertEqual(namen, ["RUN_START", "STT_START", "STT_VAD_END", "ERROR", "RUN_END"])
        self.assertEqual(b.gefragt, [])
        self.assertEqual(dict(b.meldungen)["ERROR"]["code"], "stt-no-text-recognized")
        self.assertEqual(b.vorfaelle, ["nichts_gesagt"])      # das Licht blinkte schnell rot: Alfred soll sagen können, warum

    async def test_nichts_verstanden(self):
        b = Testbruecke({"verstanden": "", "antwort": "", "ton": ""})
        namen = await self.lauf(b, (1.0, True), (1.5, False))
        self.assertEqual(namen[-2:], ["ERROR", "RUN_END"])
        self.assertNotIn("TTS_END", namen)
        self.assertEqual(b.vorfaelle, ["nicht_verstanden"])

    async def test_alfred_ist_nicht_da(self):
        b = Testbruecke(RuntimeError("keine Verbindung"))
        namen = await self.lauf(b, (1.0, True), (1.5, False))
        self.assertEqual(namen[-2:], ["ERROR", "RUN_END"])
        self.assertEqual(dict(b.meldungen)["ERROR"]["code"], "alfred")
        self.assertEqual(b.vorfaelle, ["alfred_fehler"])

    async def test_geraet_hoert_von_selbst_auf(self):
        b = Testbruecke(self.GUT)
        lauf = satellit.Lauf(b, "g2")
        aufgabe = asyncio.create_task(lauf.laufen())
        await asyncio.sleep(0.1)
        toene(lauf, (1.0, True))
        lauf.schluss()
        await asyncio.wait_for(aufgabe, 5)
        self.assertIn("TTS_END", [name for name, _ in b.meldungen])

    async def test_abgeloester_lauf_schweigt(self):
        b = Testbruecke(self.GUT)
        lauf = satellit.Lauf(b, "g3")
        aufgabe = asyncio.create_task(lauf.laufen())
        await asyncio.sleep(0.1)
        vorher = len(b.meldungen)
        lauf.stumm = True
        aufgabe.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await aufgabe
        self.assertEqual(len(b.meldungen), vorher)


if __name__ == "__main__":
    unittest.main()


SATZ = base64.b64encode(sinus(22050, 0.4)).decode()


class SatzweiseTest(unittest.IsolatedAsyncioTestCase):
    """Alfred spricht Satz für Satz: Das Gerät spielt ab dem ersten Satz, die nächsten kommen in dieselbe Tondatei."""

    async def lauf(self, bruecke: Testbruecke, nachfrage: bool = False) -> list[str]:
        bruecke.vor_stueck = []
        lauf = satellit.Lauf(bruecke, "g1", nachfrage)
        aufgabe = asyncio.create_task(lauf.laufen())
        await asyncio.sleep(0.1)
        toene(lauf, (0.4, False), (1.2, True), (1.5, False))
        await asyncio.wait_for(aufgabe, 5)
        return [name for name, _ in bruecke.meldungen]

    async def test_das_geraet_spielt_ab_dem_ersten_satz(self):
        b = Testbruecke([{"verstanden": "Wann ist der Elternabend?"},
                         {"satz": "Der Elternabend ist am Donnerstag.", "ton": SATZ, "weiter": True},
                         {"satz": "Er beginnt um sieben.", "ton": SATZ, "weiter": True}, {"ende": True}])
        namen = await self.lauf(b)
        self.assertEqual(namen, ["RUN_START", "STT_START", "STT_VAD_START", "STT_VAD_END", "STT_END", "INTENT_START", "INTENT_PROGRESS",
                                 "INTENT_END", "TTS_START", "TTS_END", "RUN_END"])
        self.assertEqual(b.sprechen_ab, [namen.index("TTS_END")], "einmal, beim ersten Satz")
        daten = dict(b.meldungen)
        self.assertRegex(daten["RUN_START"]["url"], r"^http://192\.0\.2\.1:3095/ton/[\w-]{24}\.flac$")
        self.assertEqual(daten["TTS_END"], {"url": daten["RUN_START"]["url"]})         # dieselbe Datei, die das Gerät schon spielt
        self.assertEqual(daten["INTENT_PROGRESS"], {"tts_start_streaming": "1"})
        self.assertEqual(daten["INTENT_END"], {"conversation_id": "g1", "continue_conversation": "1"})
        self.assertEqual(daten["TTS_START"], {"text": "Der Elternabend ist am Donnerstag."})
        # Als der zweite Satz ankam, wusste das Gerät schon, dass es spielen soll
        self.assertIn("TTS_END", b.vor_stueck[2])
        self.assertNotIn("INTENT_PROGRESS", b.vor_stueck[1])
        strom = b.ablage.dateien[daten["RUN_START"]["url"].rsplit("/", 1)[1]][1]
        self.assertIsInstance(strom, ton.Strom)
        self.assertTrue(strom.zu)
        self.assertEqual(b"".join(strom.stuecke)[:4], b"fLaC")
        self.assertGreaterEqual(strom.sekunden, 1.59)          # zwei Sätze von 0,4 s mit je 0,4 s Pause
        self.assertLess(strom.sekunden, 2.0)
        self.assertGreater(b.nachfrage_bis, time.monotonic())  # der nächste Start ist das Gerät selbst
        self.assertEqual(b.wortlaut, ["wann ist der e", "der elternaben", "er beginnt um "])
        self.assertEqual(b.ohne_weckwort, [False])             # nach dem Weckwort gesagt: Daraus darf Alfred lernen
        self.assertEqual(satellit.OHNE_WECKWORT[True], {"x-ohne-weckwort": "1"})
        self.assertEqual(satellit.OHNE_WECKWORT[False], {})

    async def test_alfred_hoert_schon_mit_waehrend_noch_gesprochen_wird(self):
        b = Testbruecke([{"verstanden": "Mach die Musik aus, das reicht."}, {"satz": "Gern.", "ton": SATZ, "weiter": True}, {"ende": True}])
        b.vor_stueck = []
        lauf = satellit.Lauf(b, "g1")
        aufgabe = asyncio.create_task(lauf.laufen())
        await asyncio.sleep(0.1)
        toene(lauf, (0.4, False), (1.2, True), (0.6, False), (1.0, True))
        self.assertEqual([nr for nr, _ in b.mitgehoert], [1], "das erste Stück ist da, bevor der Satz zu Ende ist")
        self.assertEqual(b.gefragt, [])
        toene(lauf, (1.5, False))
        await asyncio.wait_for(aufgabe, 5)
        self.assertEqual([nr for nr, _ in b.mitgehoert], [1, 2])
        self.assertEqual(b.schon, [(lauf.kennung, 2)])

    async def test_fehlt_ein_stueck_hoert_alfred_den_ganzen_satz(self):
        b = Testbruecke([{"verstanden": "Stopp"}, {"satz": "Gern.", "ton": SATZ, "weiter": True}, {"ende": True}])
        b.vor_stueck = []
        lauf = satellit.Lauf(b, "g1")
        aufgabe = asyncio.create_task(lauf.laufen())
        await asyncio.sleep(0.1)
        toene(lauf, (1.2, True))
        lauf.schluss()                                             # das Gerät hört mitten im Wort auf
        await asyncio.wait_for(aufgabe, 5)
        self.assertEqual(b.schon, [None])

    async def test_eine_notiz_ist_ein_satz_und_das_gespraech_bleibt_zu(self):
        b = Testbruecke([{"verstanden": "Morgen Oma anrufen."}, {"satz": "Notiert: Morgen Oma anrufen.", "ton": SATZ, "weiter": False}, {"ende": True}])
        namen = await self.lauf(b)
        self.assertEqual(namen[-6:], ["INTENT_START", "INTENT_PROGRESS", "INTENT_END", "TTS_START", "TTS_END", "RUN_END"])
        self.assertEqual(dict(b.meldungen)["INTENT_END"]["continue_conversation"], "0")
        self.assertEqual(b.nachfrage_bis, 0.0)

    async def test_alfred_antwortet_noch_im_ganzen(self):
        b = Testbruecke([{"ganz": LaufTest.GUT}])
        namen = await self.lauf(b)
        self.assertEqual(namen, ["RUN_START", "STT_START", "STT_VAD_START", "STT_VAD_END", "STT_END", "INTENT_START", "INTENT_END",
                                 "TTS_START", "TTS_END", "RUN_END"])
        daten = dict(b.meldungen)
        self.assertNotEqual(daten["TTS_END"]["url"], daten["RUN_START"]["url"])
        self.assertEqual(b.ablage.dateien[daten["TTS_END"]["url"].rsplit("/", 1)[1]][1][:4], b"fLaC")

    async def test_nichts_verstanden_und_nichts_gesagt(self):
        b = Testbruecke([{"verstanden": ""}])
        self.assertEqual((await self.lauf(b))[-2:], ["ERROR", "RUN_END"])
        self.assertEqual(dict(b.meldungen)["ERROR"]["code"], "stt-no-text-recognized")
        b = Testbruecke([{"verstanden": ""}])
        self.assertEqual((await self.lauf(b, nachfrage=True))[-2:], ["STT_VAD_END", "RUN_END"])      # nach einer Antwort: still
        self.assertEqual(b.ohne_weckwort, [True])              # und Alfred erfährt, dass der Satz ohne Weckwort kam
        b = Testbruecke([{"verstanden": "Wann ist der Elternabend?"}, {"ende": True}])
        self.assertEqual((await self.lauf(b))[-2:], ["ERROR", "RUN_END"])
        self.assertEqual(dict(b.meldungen)["ERROR"]["code"], "alfred")

    async def test_bricht_alfred_mittendrin_ab_endet_die_datei(self):
        b = Testbruecke([{"verstanden": "Wann ist der Elternabend?"}, {"satz": "Der Elternabend ist am Donnerstag.", "ton": SATZ, "weiter": True},
                         RuntimeError("Verbindung weg")])
        namen = await self.lauf(b)
        self.assertEqual(namen[-3:], ["TTS_END", "ERROR", "RUN_END"])
        strom = b.ablage.dateien[dict(b.meldungen)["RUN_START"]["url"].rsplit("/", 1)[1]][1]
        self.assertTrue(strom.zu)


    async def test_holt_das_geraet_die_datei_dreimal_nicht_ab_kommen_die_antworten_im_ganzen(self):
        warten, satellit.ABHOLEN_WARTEN = satellit.ABHOLEN_WARTEN, 0.05
        try:
            strom = [{"verstanden": "Wann ist der Elternabend?"}, {"satz": "Am Donnerstag um sieben.", "ton": SATZ, "weiter": True}, {"ende": True}]
            b = Testbruecke(list(strom))
            b.holt_ab = False
            await self.lauf(b)
            self.assertTrue(b.satzweise)            # einmal verpasst (schlechter Funk): Die nächste kommt wieder Satz für Satz
            b.antwort, b.meldungen, b.holt_ab = list(strom), [], True
            self.assertIn("INTENT_PROGRESS", await self.lauf(b))
            self.assertEqual(b.nicht_abgeholt, 0)   # abgeholt: Es wird wieder von vorn gezählt
            b.holt_ab = False
            for _ in range(satellit.NICHT_ABGEHOLT_AUS):
                b.antwort, b.meldungen = list(strom), []
                await self.lauf(b)
            self.assertFalse(b.satzweise)
            b.antwort, b.meldungen = LaufTest.GUT, []
            namen = await self.lauf(b)
            self.assertNotIn("INTENT_PROGRESS", namen)
            self.assertIsNone(dict(b.meldungen)["RUN_START"])
            self.assertEqual(namen[-4:], ["INTENT_END", "TTS_START", "TTS_END", "RUN_END"])
        finally:
            satellit.ABHOLEN_WARTEN = warten


class StromTest(unittest.IsolatedAsyncioTestCase):
    """Die Tondatei, die noch wächst."""

    async def test_stuecke_kommen_gleich_und_stille_fuellt_luecken(self):
        s = ton.Strom(48000, 1)
        self.assertEqual(s.rest(), 0.0)
        self.assertAlmostEqual(s.dazu(sinus(22050, 0.4)), 0.4, delta=0.01)
        self.assertEqual(b"".join(s.stuecke)[:4], b"fLaC")
        groesse = sum(map(len, s.stuecke))
        self.assertGreater(groesse, 2000)                       # der Ton ist schon unterwegs, bevor die Datei zu ist
        self.assertAlmostEqual(s.rest(), 0.8, delta=0.1)
        hueter = asyncio.create_task(s.luecke_fuellen())
        await asyncio.sleep(0.6)                                # niemand legt nach: Stille hält das Abspielen am Laufen
        self.assertGreater(s.sekunden, 1.0)
        self.assertGreater(s.rest(), 0.2)
        s.schliessen()
        await asyncio.wait_for(hueter, 1)
        laenge = s.sekunden
        s.stille(1.0)                                           # nach dem Schließen kommt nichts mehr dazu
        self.assertEqual(s.sekunden, laenge)
        self.assertGreater(sum(map(len, s.stuecke)), groesse)

    def test_die_stille_um_einen_satz_kommt_weg(self):
        # Die Stimme liefert jeden Satz mit Stille davor und dahinter. Zwischen zwei Stücken zählt nur die gewollte Pause
        with wave.open(io.BytesIO(sinus(22050, 0.4)), "rb") as w:
            mitte = w.readframes(w.getnframes())
        roh = io.BytesIO()
        with wave.open(roh, "wb") as w:
            w.setnchannels(1), w.setsampwidth(2), w.setframerate(22050)
            w.writeframes(b"\x00\x00" * 4410 + mitte + b"\x00\x00" * 4410)
        s = ton.Strom(48000, 1)
        self.assertAlmostEqual(s.dazu(roh.getvalue(), 0.15), 0.46, delta=0.03)      # 0,8 s kamen an, 0,4 s Ton und ein schmaler Rand bleiben
        self.assertAlmostEqual(s.sekunden, 0.61, delta=0.03)
        s.schliessen()

    async def test_das_geraet_bekommt_die_datei_waehrend_sie_waechst(self):
        from aiohttp.test_utils import TestClient, TestServer
        ablage = ton.Ablage()
        s = ton.Strom(48000, 1)
        name = ablage.legen(s, "flac", "audio/flac")
        s.dazu(sinus(22050, 0.4))
        async with TestClient(TestServer(ablage.seite())) as kunde:
            antwort = await kunde.get(f"/ton/{name}")
            self.assertEqual(antwort.status, 200)
            self.assertEqual(antwort.headers["content-type"], "audio/flac")
            self.assertNotIn("content-length", {k.lower() for k in antwort.headers})
            anfang = await antwort.content.readexactly(4)       # der Anfang ist da, obwohl die Datei noch offen ist
            self.assertEqual(anfang, b"fLaC")
            s.dazu(sinus(22050, 0.4))
            s.schliessen()
            rest = await asyncio.wait_for(antwort.content.read(), 5)
            self.assertEqual(anfang + rest, b"".join(s.stuecke))
            self.assertEqual((await kunde.get("/ton/gibt-es-nicht.flac")).status, 404)


def sendung(art: str, sekunden: float = 2.0) -> bytes:
    """Ein erfundener Sender: ein Sinuston als MP3 oder AAC (ADTS), wie Radiosender ihn schicken."""
    import av
    import numpy as np
    aus, rahmen = io.BytesIO(), 1152 if art == "mp3" else 1024
    with av.open(aus, "w", format="mp3" if art == "mp3" else "adts") as c:
        spur = c.add_stream("libmp3lame" if art == "mp3" else "aac", rate=44100, layout="stereo")
        werte = (np.sin(np.arange(int(44100 * sekunden) // rahmen * rahmen) * 2 * np.pi * 440 / 44100) * 0.3).astype(np.float32)
        for i in range(0, len(werte), rahmen):
            stueck = np.stack([werte[i:i + rahmen]] * 2)
            bild = av.AudioFrame.from_ndarray(np.ascontiguousarray(stueck), format="fltp", layout="stereo")
            bild.sample_rate, bild.pts = 44100, i
            for p in spur.encode(bild):
                c.mux(p)
        for p in spur.encode(None):
            c.mux(p)
    return aus.getvalue()


def flac_dauer(daten: bytes) -> tuple[float, int, int]:
    """Wie lang ein FLAC-Strom ist (ohne Gesamtlänge im Kopf, wie beim Radio), mit Abtastrate und Kanälen."""
    import av
    n, rate, kanaele = 0, 0, 0
    with av.open(io.BytesIO(daten), format="flac") as c:
        for bild in c.decode(audio=0):
            n, rate, kanaele = n + bild.samples, bild.sample_rate, len(bild.layout.channels)
    return n / (rate or 1), rate, kanaele


class MusikTest(unittest.IsolatedAsyncioTestCase):
    """Musik am Gerät: erst wenn Alfred fertig gesprochen hat, aus auf Zuruf, und die Brücke merkt, wenn sie endet
    oder gar nicht erst ankommt."""

    def setUp(self):
        self.anlauf = satellit.MUSIK_ANLAUF
        satellit.MUSIK_ANLAUF = 0.3

    def tearDown(self):
        satellit.MUSIK_ANLAUF = self.anlauf

    def bruecke(self):
        b = satellit.Bruecke(None)
        befehle = []

        class Cli:
            def media_player_command(self, key, media_url=None, announcement=None, command=None):
                befehle.append((key, media_url, announcement, command))
        b.cli = Cli()
        b.basis = "http://192.0.2.1:3095"
        b.lautsprecher, b.lage = 3, "bereit"
        return b, befehle

    @staticmethod
    async def bis(bedingung, sekunden: float = 3.0):
        ende = time.monotonic() + sekunden
        while not bedingung() and time.monotonic() < ende:
            await asyncio.sleep(0.02)

    def stand(self, b, zustand):
        b.zustand(satellit.MediaPlayerEntityState(key=3, state=zustand, volume=0.5))

    async def test_musik_erst_nach_alfreds_antwort(self):
        b, befehle = self.bruecke()
        b.spricht = True
        b.musik_annehmen({"url": "https://radio.example/jazz.mp3", "name": "Beispiel Jazz"})
        await asyncio.sleep(0.6)
        self.assertEqual(befehle, [], "Alfred spricht noch")
        b.spricht = False
        await self.bis(lambda: befehle)
        self.assertEqual(len(befehle), 1)
        key, url, ansage, _ = befehle[0]
        self.assertEqual((key, ansage), (3, False))
        self.assertTrue(url.startswith("http://192.0.2.1:3095/ton/") and url.endswith(".flac"), "das Gerät holt den Sender bei der Brücke, als FLAC")
        self.assertEqual(b.ablage.radio_url, "https://radio.example/jazz.mp3")
        self.assertEqual(b.musik, "Beispiel Jazz")
        # Alfred spricht über die Musik: Das ist seine Stimme, die Musik selbst nicht
        self.stand(b, satellit.MediaPlayerState.PLAYING)
        self.assertFalse(b.spricht)
        b.ablage.radio_ton = b.ablage.radio_name
        await b.musik_aufgabe
        self.assertEqual((b.musik, b.musik_fehler), ("Beispiel Jazz", ""), "das Gerät spielt")
        b.gleich_sprechen()
        self.stand(b, satellit.MediaPlayerState.ANNOUNCING)
        self.assertTrue(b.spricht)
        self.stand(b, satellit.MediaPlayerState.PLAYING)
        self.assertFalse(b.spricht)
        self.assertEqual(b.musik, "Beispiel Jazz")

    async def test_musik_aus_wartet_auf_nichts(self):
        """„Stopp“ heißt jetzt: auch solange Alfred noch antwortet oder das Gerät weiter zuhört."""
        b, befehle = self.bruecke()
        b.musik, b.musik_lief, b.spricht = "A", True, True
        b.lauf_aufgabe = asyncio.create_task(asyncio.sleep(5))
        los = time.monotonic()
        b.musik_annehmen({"aus": True})
        await b.musik_aufgabe
        self.assertLess(time.monotonic() - los, 0.2)
        self.assertEqual(befehle[-1][3], satellit.MediaPlayerCommand.STOP)
        self.assertFalse(befehle[-1][2], "nur die Musik, nicht die Ansage")
        self.assertEqual(b.musik, "")
        b.lauf_aufgabe.cancel()

    async def test_neuer_sender_wartet_nur_bis_die_antwort_vorbei_ist(self):
        """Meldet das Gerät Alfreds Stimme nicht (über laufender Musik), zählt, wie lang die Antwort ist."""
        b, befehle = self.bruecke()
        luft, satellit.SPRECHEN_LUFT = satellit.SPRECHEN_LUFT, 0.2
        self.addCleanup(setattr, satellit, "SPRECHEN_LUFT", luft)
        b.gleich_sprechen()
        self.assertGreater(b.sprechen_bis, time.monotonic() + 10)
        b.spricht_noch(0.5)
        self.assertTrue(b.redet())
        los = time.monotonic()
        b.musik_annehmen({"url": "http://radio.example/f.mp3", "name": "F"})
        await self.bis(lambda: befehle)
        self.assertGreater(time.monotonic() - los, 0.6, "erst die Antwort")
        self.assertLess(time.monotonic() - los, 3)
        b.musik_aufgabe.cancel()

    async def test_musik_aus_und_ende(self):
        b, befehle = self.bruecke()
        b.musik_annehmen({"url": "http://radio.example/a.mp3", "name": "A"})
        await self.bis(lambda: befehle)
        self.stand(b, satellit.MediaPlayerState.PLAYING)
        b.ablage.radio_ton = b.ablage.radio_name
        await b.musik_aufgabe
        b.musik_annehmen({"aus": True})
        await b.musik_aufgabe
        self.assertEqual(befehle[-1][3], satellit.MediaPlayerCommand.STOP)
        self.assertEqual((b.musik, b.ablage.radio_name, b.musik_fehler), ("", "", ""))
        # Die Musik endet von selbst. Ein „nichts spielt“, bevor sie angefangen hat, ist noch kein Ende (das Gerät lädt)
        b.musik_annehmen({"url": "http://radio.example/b.mp3", "name": "B"})
        await self.bis(lambda: b.musik == "B")
        self.stand(b, satellit.MediaPlayerState.IDLE)
        self.assertEqual(b.musik, "B", "lädt noch")
        self.stand(b, satellit.MediaPlayerState.PLAYING)
        b.ablage.radio_ton = b.ablage.radio_name
        self.stand(b, satellit.MediaPlayerState.IDLE)
        self.assertEqual((b.musik, b.musik_fehler), ("", ""))
        # Nur Adressen aus dem Netz
        vorher = b.musik_aufgabe
        b.musik_annehmen({"url": "file:///etc/passwd", "name": "X"})
        self.assertIs(b.musik_aufgabe, vorher)
        await vorher
        self.assertEqual(b.musik, "")

    async def test_spielt_das_geraet_nicht_sagt_alfred_es(self):
        """Bleibt es still, erfährt Alfred es und sagt es."""
        b, befehle = self.bruecke()
        b.musik_annehmen({"url": "http://radio.example/c.mp3", "name": "C"})
        await b.musik_aufgabe
        self.assertEqual((b.musik, b.musik_fehler, b.ablage.radio_name), ("", "C", ""))
        self.assertEqual(befehle[-1][3], satellit.MediaPlayerCommand.STOP, "nichts halb Geladenes bleibt stehen")
        # Holt das Gerät den Sender aber schon eine Weile, spielt es ihn, auch wenn es keinen neuen Zustand meldet (Senderwechsel)
        b.musik_fehler = ""
        b.musik_annehmen({"url": "http://radio.example/d.mp3", "name": "D"})
        await self.bis(lambda: b.musik == "D")
        b.ablage.radio_holt, b.ablage.radio_ton = (b.ablage.radio_name, time.monotonic() - 10), b.ablage.radio_name
        await b.musik_aufgabe
        self.assertEqual((b.musik, b.musik_fehler), ("D", ""))
        # Kam nur Stille (der Sender schweigt), hat das Gerät zwar gespielt, zu hören war aber nichts
        b.musik_annehmen({"url": "http://radio.example/e.mp3", "name": "E"})
        await self.bis(lambda: b.musik == "E")
        self.stand(b, satellit.MediaPlayerState.PLAYING)
        self.stand(b, satellit.MediaPlayerState.IDLE)
        self.assertEqual((b.musik, b.musik_fehler), ("", "E"))

    def test_senderart_am_ton(self):
        self.assertEqual(ton.senderart(b"ID3\x04\x00" + bytes(20)), "mp3")
        self.assertEqual(ton.senderart(b"\xff\xfb\x90\x00" + bytes(20), "audio/aacp"), "mp3", "der Ton geht vor die Angabe")
        self.assertEqual(ton.senderart(bytes(3) + b"\xff\xf1\x50\x80" + bytes(20), "audio/mpeg"), "aac")
        self.assertEqual(ton.senderart(b"unlesbar", "audio/aac"), "aac")
        self.assertEqual(ton.senderart(b"unlesbar", ""), "mp3")

    async def test_der_sender_wird_als_flac_durchgereicht(self):
        from aiohttp import web
        from aiohttp.test_utils import TestClient, TestServer
        sender = web.Application()
        mp3, aac = sendung("mp3"), sendung("aac")

        def anbieten(daten, art):
            async def strom(anfrage):
                self.assertNotIn("icy-metadata", {k.lower() for k in anfrage.headers})
                a = web.StreamResponse(headers={"content-type": art})
                await a.prepare(anfrage)
                for i in range(0, len(daten), 4000):
                    await a.write(daten[i:i + 4000])
                return a
            return strom
        sender.router.add_get("/live.mp3", anbieten(mp3, "audio/mpeg"))
        sender.router.add_get("/live.aac", anbieten(aac, "audio/aacp"))
        sender.router.add_get("/falsch.mp3", anbieten(aac, "audio/mpeg"))     # AAC, das sich MP3 nennt
        async with TestServer(sender) as quelle:
            ablage = ton.Ablage()
            async with TestClient(TestServer(ablage.seite())) as geraet:
                for pfad in ("/live.mp3", "/live.aac", "/falsch.mp3"):
                    name = ablage.radio(str(quelle.make_url(pfad)))
                    self.assertTrue(name.endswith(".flac"))
                    r = await geraet.get(f"/ton/{name}")
                    self.assertEqual((r.status, r.headers["content-type"]), (200, "audio/flac"), pfad)
                    daten = await r.read()
                    self.assertEqual(daten[:4], b"fLaC")
                    dauer, rate, kanaele = flac_dauer(daten)
                    self.assertEqual((rate, kanaele), (48000, 2), pfad)
                    self.assertAlmostEqual(dauer, 2.0 + ton.RADIO_VORSPRUNG, delta=0.3, msg=pfad)
                    self.assertEqual(ablage.radio_ton, name)
                    self.assertIsNone(ablage.radio_holt, "nach dem Ende holt das Gerät nichts mehr")
                self.assertEqual((await geraet.get("/ton/geraten.flac")).status, 404)
                # Für viele Antworten danach bleibt der Sender da
                for i in range(12):
                    ablage.legen(b"x", "wav", "audio/wav")
                self.assertTrue(ablage.radio_name == name)
                # Gibt es den Sender nicht, kommt nur kurz Stille, und die Brücke weiß, dass kein Ton da war
                name = ablage.radio(str(quelle.make_url("/gibt-es-nicht.mp3")))
                self.assertLess(flac_dauer(await (await geraet.get(f"/ton/{name}")).read())[0], 1.5)
                self.assertNotEqual(ablage.radio_ton, name)

    async def test_ein_langsamer_sender_laesst_das_geraet_nicht_warten(self):
        """Das Gerät legt nach fünf Sekunden ohne Antwort auf. Es bekommt deshalb sofort Stille, und die reißt nicht ab, bis der Sender da ist."""
        from aiohttp import web
        from aiohttp.test_utils import TestClient, TestServer
        sender, mp3 = web.Application(), sendung("mp3")

        async def spaet(anfrage):
            await asyncio.sleep(1.5)
            return web.Response(body=mp3, content_type="audio/mpeg")
        sender.router.add_get("/spaet.mp3", spaet)
        async with TestServer(sender) as quelle:
            ablage = ton.Ablage()
            async with TestClient(TestServer(ablage.seite())) as geraet:
                name, beginn = ablage.radio(str(quelle.make_url("/spaet.mp3"))), time.monotonic()
                r = await geraet.get(f"/ton/{name}")
                daten = await r.content.readany()
                self.assertLess(time.monotonic() - beginn, 1.0, "die Antwort kommt vor dem Sender")
                self.assertNotEqual(ablage.radio_ton, name, "bis hierher ist es nur Stille")
                pause, letzte = 0.0, time.monotonic()
                async for stueck in r.content.iter_any():
                    pause, letzte = max(pause, time.monotonic() - letzte), time.monotonic()
                    daten += stueck
                self.assertLess(pause, 1.0, "dem Gerät geht der Ton nicht aus")
                self.assertAlmostEqual(flac_dauer(daten)[0], 1.5 + ton.RADIO_VORSPRUNG + 2.0, delta=0.5)
                self.assertEqual(ablage.radio_ton, name)
