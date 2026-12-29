"""Ton für das Sprachgerät: vom Gerät kommt roher Ton (16 kHz), zum Gerät geht eine Tondatei in dem Format, das es spielen kann."""
import asyncio
import io
import secrets
import time
import wave
from fractions import Fraction

import av
import numpy as np
import soundfile
import soxr
import aiohttp
from aiohttp import web


def log(*teile: object) -> None:
    print(time.strftime("%Y-%m-%dT%H:%M:%S"), *teile, flush=True)


def wav16(pcm: bytes) -> bytes:
    """Roher Ton vom Gerät (16 kHz, 16 Bit, ein Kanal) als WAV-Datei."""
    aus = io.BytesIO()
    with wave.open(aus, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(pcm)
    return aus.getvalue()


def pegel(pcm: bytes) -> float:
    """Wie laut ein Stück rohen Tons ist (16 Bit), in dBFS: 0 ist das Lauteste, was geht, reine Stille (nur Nullen) -120."""
    werte = np.frombuffer(pcm[: len(pcm) // 2 * 2], dtype="<i2").astype(np.float32)
    if not werte.size:
        return -120.0
    mittel = float(np.sqrt(np.mean(werte * werte))) / 32768.0
    return max(-120.0, 20.0 * float(np.log10(mittel))) if mittel > 0 else -120.0


def dauer(wav: bytes) -> float:
    """Wie lang eine WAV-Datei ist, in Sekunden."""
    with wave.open(io.BytesIO(wav), "rb") as w:
        return w.getnframes() / (w.getframerate() or 1)


def fuers_geraet(wav: bytes, art: str = "flac", rate: int = 48000, kanaele: int = 1) -> tuple[bytes, str, str]:
    """Alfreds Stimme (WAV) in das Format des Geräts bringen. Gibt Datei, Endung und Inhaltsart zurück."""
    with wave.open(io.BytesIO(wav), "rb") as w:
        if w.getsampwidth() != 2:
            raise ValueError("Die Stimme kommt nicht als 16-Bit-Ton.")
        werte = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
        if w.getnchannels() > 1:
            werte = werte.reshape(-1, w.getnchannels()).mean(axis=1)
        von = w.getframerate()
    if von != rate:
        werte = soxr.resample(werte, von, rate)
    werte = np.clip(werte, -1.0, 1.0)
    if kanaele > 1:
        werte = np.repeat(werte[:, None], kanaele, axis=1)
    art = art.lower()
    if art not in ("flac", "wav"):
        art = "flac"
    aus = io.BytesIO()
    soundfile.write(aus, werte, rate, format=art.upper(), subtype="PCM_16")
    return aus.getvalue(), art, "audio/flac" if art == "flac" else "audio/wav"


def werte_aus(wav: bytes, rate: int) -> np.ndarray:
    """Alfreds Stimme (WAV) als Zahlenreihe mit einem Kanal und der Abtastrate des Geräts."""
    with wave.open(io.BytesIO(wav), "rb") as w:
        if w.getsampwidth() != 2:
            raise ValueError("Die Stimme kommt nicht als 16-Bit-Ton.")
        werte = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
        if w.getnchannels() > 1:
            werte = werte.reshape(-1, w.getnchannels()).mean(axis=1)
        von = w.getframerate()
    if von != rate:
        werte = soxr.resample(werte, von, rate)
    return np.clip(werte, -1.0, 1.0)


class Strom:
    """Eine Tondatei (FLAC), die noch wächst: Das Gerät spielt schon den ersten Satz, während Alfred den nächsten spricht.

    Die Datei entsteht Stück für Stück. Wer sie abholt, bekommt erst alles, was schon da ist, und dann jedes neue Stück, bis sie zu ist.
    Kommt eine Weile kein neuer Satz, füllt `luecke_fuellen` mit Stille auf, damit das Abspielen am Gerät nicht abreißt.
    """

    def __init__(self, rate: int = 48000, kanaele: int = 1):
        self.rate, self.kanaele = rate, kanaele
        self.stuecke: list[bytes] = []
        self.neu = asyncio.Event()
        self.zu = False
        self.sekunden = 0.0             # so viel Ton steckt in der Datei
        self.beginn = 0.0               # wann der erste Ton hineinkam (etwa dann fängt das Gerät an zu spielen)
        self.abgeholt = False
        self._ort = self._ende = 0
        self._datei = soundfile.SoundFile(self, mode="w", samplerate=rate, channels=kanaele, format="FLAC", subtype="PCM_16")

    # ── als Datei für die Ton-Bibliothek: Sie schreibt vorn an, springt beim Schließen aber noch einmal an den Anfang zurück,
    #    um die Länge nachzutragen. Was schon unterwegs ist, lässt sich nicht mehr ändern: Solche Nachträge fallen weg.
    def write(self, daten) -> int:
        daten = bytes(daten)
        neu = daten[max(0, self._ende - self._ort):] if self._ort + len(daten) > self._ende else b""
        if neu:
            self.stuecke.append(neu)
            self._ende += len(neu)
            self.neu.set()
        self._ort += len(daten)
        return len(daten)

    def seek(self, ort: int, woher: int = 0) -> int:
        self._ort = ort if woher == 0 else self._ort + ort if woher == 1 else self._ende + ort
        return self._ort

    def tell(self) -> int:
        return self._ort

    def flush(self) -> None:
        pass

    # ── für die Brücke
    def _schreiben(self, werte: np.ndarray) -> None:
        if self.zu or not len(werte):
            return
        if not self.beginn:
            self.beginn = time.monotonic()
        self._datei.write(np.repeat(werte[:, None], self.kanaele, axis=1) if self.kanaele > 1 else werte)
        self.sekunden += len(werte) / self.rate

    def dazu(self, wav: bytes, pause: float = 0.4) -> float:
        """Einen gesprochenen Satz anhängen, mit einer kleinen Pause danach. Gibt seine Länge in Sekunden zurück.
        Die Stimme hängt vor und hinter jeden Satz selbst gut 0,2 s Stille. Die kommt weg, sonst klingt es zwischen den Stücken abgehackt:
        Wie lang die Pause ist, bestimmt allein `pause` (kurz nach einem Komma, länger nach einem Satzende)."""
        werte = werte_aus(wav, self.rate)
        laut = np.flatnonzero(np.abs(werte) > 0.012)
        if len(laut):
            rand = int(0.03 * self.rate)
            werte = werte[max(0, laut[0] - rand):laut[-1] + rand]
        self._schreiben(werte)
        self.stille(pause)
        return len(werte) / self.rate

    def stille(self, sekunden: float) -> None:
        self._schreiben(np.zeros(int(sekunden * self.rate), dtype=np.float32))

    def rest(self) -> float:
        """So viele Sekunden Ton hat das Gerät noch vor sich."""
        return max(0.0, self.beginn + self.sekunden - time.monotonic()) if self.beginn else 0.0

    async def luecke_fuellen(self, vorrat: float = 0.6) -> None:
        """Solange die Datei offen ist: Stille nachlegen, bevor dem Gerät der Ton ausgeht."""
        while not self.zu:
            if self.beginn and self.rest() < vorrat:
                self.stille(0.3)
            await asyncio.sleep(0.1)

    def schliessen(self) -> None:
        if self.zu:
            return
        try:
            self._datei.close()
        finally:
            self.zu = True
            self.neu.set()


def senderart(anfang: bytes, inhaltsart: str = "") -> str:
    """Ob ein Sender MP3 oder AAC schickt, am Ton selbst: Manche Sender nennen sich „audio/mpeg“ und schicken AAC.
    AAC (ADTS) beginnt jedes Stück mit 0xFFF und Schicht 0, MP3 mit 0xFFE und einer Schicht ungleich 0. Erst wenn im Anfang keins
    von beiden zu finden ist, gilt die Angabe des Senders."""
    if anfang.startswith(b"ID3"):
        return "mp3"
    for i in range(min(len(anfang), 8192) - 1):
        if anfang[i] == 0xFF and anfang[i + 1] & 0xF6 == 0xF0:
            return "aac"
        if anfang[i] == 0xFF and anfang[i + 1] & 0xE0 == 0xE0 and anfang[i + 1] & 0x06:
            return "mp3"
    return "aac" if "aac" in inhaltsart.lower() else "mp3"


# So viel Stille bekommt das Gerät voraus, und so lange darf ein Sender auf seinen ersten Ton warten lassen
RADIO_VORSPRUNG = 0.5
RADIO_GEDULD = 14.0


class _Senke:
    """Hier schreibt der FLAC-Schreiber hinein, die Brücke nimmt es Stück für Stück heraus. Ohne seek: ein Strom ohne Ende."""

    def __init__(self) -> None:
        self.puffer = bytearray()

    def write(self, daten) -> int:
        self.puffer += bytes(daten)
        return len(daten)

    def nehmen(self) -> bytes:
        daten, self.puffer = bytes(self.puffer), bytearray()
        return daten


class Umwandler:
    """Einen Sender (MP3 oder AAC) unterwegs in FLAC wandeln, wie das Gerät Musik spielt (48 kHz, zwei Kanäle).
    Das Gerät kann nur FLAC und Opus. Home Assistant macht es genauso. Solange der Sender noch nichts geschickt hat, kommt Stille heraus:
    Das Gerät wartet nur fünf Sekunden auf den ersten Ton und legt dann auf."""

    def __init__(self, art: str = "", rate: int = 48000, kanaele: int = 2):
        self.rate, self.form = rate, "stereo" if kanaele > 1 else "mono"
        self.kanaele = 2 if kanaele > 1 else 1
        self.ein = None
        self.umrechnen = av.AudioResampler(format="s16", layout=self.form, rate=rate)
        self.senke = _Senke()
        self.aus = av.open(self.senke, "w", format="flac")
        self.spur = self.aus.add_stream("flac", rate=rate, layout=self.form)
        self.spur.codec_context.format = "s16"
        self.fehler = 0
        self.werte = 0                      # so viele Tonwerte sind schon hineingegangen
        if art:
            self.sender(art)

    def sender(self, art: str) -> None:
        """Jetzt ist klar, was der Sender schickt ("mp3" oder "aac")."""
        self.ein = av.CodecContext.create(art, "r")

    @property
    def sekunden(self) -> float:
        """So viel Ton steckt schon im Strom."""
        return self.werte / self.rate

    def _schreiben(self, bild: av.AudioFrame) -> None:
        # Stille und Sender kommen aus zwei Uhren. Im Strom läuft nur eine
        bild.pts, bild.time_base = self.werte, Fraction(1, self.rate)
        self.werte += bild.samples
        for p in self.spur.encode(bild):
            self.aus.mux(p)

    def stille(self, sekunden: float) -> bytes:
        bild = av.AudioFrame.from_ndarray(np.zeros((1, int(sekunden * self.rate) * self.kanaele), dtype=np.int16), format="s16", layout=self.form)
        bild.sample_rate = self.rate
        self._schreiben(bild)
        return self.senke.nehmen()

    def rein(self, stueck: bytes) -> bytes:
        """Ein Stück vom Sender hinein, was es an FLAC ergibt, heraus (auch leer: das Stück war zu kurz für einen Rahmen)."""
        for paket in self.ein.parse(stueck):
            try:
                bilder = self.ein.decode(paket)
            except av.error.FFmpegError:
                self.fehler += 1            # ein kaputtes Stück überspringen, wie jeder Radioempfänger
                continue
            for bild in bilder:
                for gleich in self.umrechnen.resample(bild):
                    self._schreiben(gleich)
        return self.senke.nehmen()


class Ablage:
    """Hier holt das Gerät Alfreds Antwort ab. Jede Datei hat eine Adresse, die niemand raten kann, und ist nach kurzer Zeit wieder weg."""

    def __init__(self, dauer: float = 180.0, hoechstens: int = 8):
        self.dauer, self.hoechstens = dauer, hoechstens
        self.dateien: dict[str, tuple[float, bytes | Strom, str]] = {}
        # Das Radio: immer nur ein Sender, unter einer eigenen Adresse. Er fällt nicht mit den Antworten heraus
        self.radio_name = ""
        self.radio_url = ""
        self.radio_format = (48000, 2)     # wie das Gerät Musik spielt (die Brücke liest es beim Anmelden)
        # Welchen Sender das Gerät gerade holt, seit wann: Holt es ihn nach ein paar Sekunden noch, spielt es ihn auch
        self.radio_holt: tuple[str, float] | None = None
        self.radio_ton = ""                # von welchem Sender schon wirklich Ton kam (davor ist es nur Stille)

    def radio(self, url: str) -> str:
        """Einen Sender ablegen: Das Gerät holt ihn hier, die Brücke holt ihn aus dem Netz, wandelt ihn in FLAC und reicht ihn
        durch. So spricht das Gerät nur mit der Brücke (wenig Speicher, keine Verschlüsselung auf dem Gerät)."""
        self.radio_name, self.radio_url = f"{secrets.token_urlsafe(18)}.flac", url
        return self.radio_name

    def radio_spielt(self, name: str, mindestens: float = 5.0) -> bool:
        """Holt das Gerät diesen Sender schon eine Weile, und kam auch Ton? Kann es ihn nicht spielen, legt es nach dem ersten Stück auf."""
        return self.radio_ton == name and self.radio_holt is not None and self.radio_holt[0] == name and time.monotonic() - self.radio_holt[1] >= mindestens

    def _aufraeumen(self) -> None:
        jetzt = time.monotonic()
        for name in [n for n, (bis, _, _) in self.dateien.items() if bis < jetzt]:
            del self.dateien[name]
        while len(self.dateien) >= self.hoechstens:
            del self.dateien[next(iter(self.dateien))]

    def legen(self, daten: "bytes | Strom", endung: str, inhaltsart: str) -> str:
        self._aufraeumen()
        name = f"{secrets.token_urlsafe(18)}.{endung}"
        self.dateien[name] = (time.monotonic() + self.dauer, daten, inhaltsart)
        return name

    async def holen(self, anfrage: web.Request) -> web.Response:
        self._aufraeumen()
        if self.radio_name and anfrage.match_info["name"] == self.radio_name:
            return await self._radio(anfrage, self.radio_name, self.radio_url, *self.radio_format)
        eintrag = self.dateien.get(anfrage.match_info["name"])
        if not eintrag:
            return web.Response(status=404, text="Das gibt es hier nicht.")
        if isinstance(eintrag[1], Strom):
            return await self._stroemen(anfrage, eintrag[1], eintrag[2])
        return web.Response(body=eintrag[1], content_type=eintrag[2], headers={"cache-control": "no-store"})

    @staticmethod
    async def _stroemen(anfrage: web.Request, strom: Strom, inhaltsart: str) -> web.StreamResponse:
        """Eine Datei ausliefern, die noch wächst: erst was da ist, dann jedes neue Stück, bis sie zu ist."""
        antwort = web.StreamResponse(status=200, headers={"content-type": inhaltsart, "cache-control": "no-store"})
        await antwort.prepare(anfrage)
        strom.abgeholt = True
        geschickt = 0
        try:
            while True:
                while geschickt < len(strom.stuecke):
                    await antwort.write(strom.stuecke[geschickt])
                    geschickt += 1
                if strom.zu:
                    break
                strom.neu.clear()
                if geschickt < len(strom.stuecke) or strom.zu:
                    continue
                try:
                    await asyncio.wait_for(strom.neu.wait(), 90)
                except asyncio.TimeoutError:
                    break
            await antwort.write_eof()
        except (ConnectionError, asyncio.CancelledError):
            pass                        # das Gerät hat aufgehört zu spielen (Stopp, neues Weckwort)
        return antwort

    async def _sender_holen(self, url: str, stuecke: "asyncio.Queue[tuple[bytes, str] | None]") -> None:
        """Den Sender aus dem Netz holen, Stück für Stück in die Schlange. Am Ende kommt None. Ohne „Icy-MetaData“: Sonst mischt der
        Sender Titelzeilen in den Ton."""
        try:
            async with aiohttp.ClientSession() as netz, netz.get(url, headers={"user-agent": "Alfred/1.0"},
                                                                  timeout=aiohttp.ClientTimeout(total=None, sock_connect=10, sock_read=30)) as q:
                if q.status != 200:
                    log(f"Radio: Der Sender antwortet mit {q.status}.")
                else:
                    async for stueck in q.content.iter_chunked(8192):
                        await stuecke.put((stueck, q.headers.get("content-type", "")))
        except (OSError, aiohttp.ClientError, asyncio.TimeoutError) as e:
            log("Radio: Der Sender ist nicht zu erreichen:", type(e).__name__)
        await stuecke.put(None)

    async def _radio(self, anfrage: web.Request, name: str, url: str, rate: int, kanaele: int) -> web.StreamResponse:
        """Den Sender durchreichen, in FLAC gewandelt, Stück für Stück, bis das Gerät aufhört (Stopp, ein neuer Sender) oder der
        Sender endet. Das Gerät bekommt sofort eine Antwort und Stille, bis der Sender da ist: Es wartet nur fünf Sekunden."""
        antwort = web.StreamResponse(status=200, headers={"content-type": "audio/flac", "cache-control": "no-store"})
        seit, roh, raus, erster = time.monotonic(), 0, 0, 0.0
        stuecke: asyncio.Queue[tuple[bytes, str] | None] = asyncio.Queue(maxsize=32)
        holt = asyncio.create_task(self._sender_holen(url, stuecke))
        try:
            umwandler = await asyncio.to_thread(Umwandler, "", rate, kanaele)
            await antwort.prepare(anfrage)
            self.radio_holt = (name, time.monotonic())
            await antwort.write(await asyncio.to_thread(umwandler.stille, RADIO_VORSPRUNG))
            while True:
                try:
                    stueck = await asyncio.wait_for(stuecke.get(), 0.25)
                except asyncio.TimeoutError:
                    # Nichts da: Nur so viel Stille, dass dem Gerät der Ton nicht ausgeht. Die meisten Sender schicken einen Vorrat voraus
                    fehlt = time.monotonic() - seit + RADIO_VORSPRUNG - umwandler.sekunden
                    if fehlt > 0:
                        await antwort.write(await asyncio.to_thread(umwandler.stille, fehlt))
                    if not erster and time.monotonic() - seit > RADIO_GEDULD:
                        log(f"Radio: Vom Sender kam in {RADIO_GEDULD:.0f} s kein Ton.")
                        break
                    continue
                if stueck is None:
                    break
                roh += len(stueck[0])
                if umwandler.ein is None:
                    art = senderart(*stueck)
                    umwandler.sender(art)
                # Das Wandeln rechnet ein paar Millisekunden: nicht dort, wo das Gerät seinen Ton schickt
                daten = await asyncio.to_thread(umwandler.rein, stueck[0])
                if daten:
                    raus += len(daten)
                    await antwort.write(daten)
                    if not erster:
                        erster = time.monotonic() - seit
                        self.radio_ton = name
                        log(f"Radio: Der Sender ist da, nach {erster:.1f} s ({art.upper()}, als FLAC {rate // 1000} kHz).")
                if umwandler.fehler > 200:
                    log("Radio: Der Sender schickt nur Unlesbares.")
                    break
        except (ConnectionError, asyncio.CancelledError, aiohttp.ClientError, asyncio.TimeoutError):
            pass                        # das Gerät hat aufgehört
        except Exception as e:  # noqa: BLE001
            log("Radio: Umwandeln ging nicht:", type(e).__name__, str(e)[:120])
        finally:
            holt.cancel()
        if self.radio_holt and self.radio_holt[0] == name:
            self.radio_holt = None
        log(f"Radio: Schluss nach {time.monotonic() - seit:.0f} s ({roh // 1024} KB vom Sender, {raus // 1024} KB ans Gerät).")
        return antwort

    def seite(self) -> web.Application:
        app = web.Application()
        app.router.add_get("/ton/{name}", self.holen)
        return app
