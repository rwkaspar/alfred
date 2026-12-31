"""Merkt, wann jemand zu sprechen anfängt und wann der Satz zu Ende ist. Reine Rechnung, ohne Ton und ohne Gerät."""
from dataclasses import dataclass

ANFANG, ENDE, NICHTS, LANG = "anfang", "ende", "nichts", "lang"


@dataclass
class Sprechpause:
    anlauf: float = 0.2        # so lange muss jemand sprechen, damit es als Satz gilt (ein Knacken ist keiner)
    mindestens: float = 0.5    # kürzer ist kein Satz
    stille: float = 1.0        # so viel Stille beendet den Satz
    warten: float = 8.0        # sagt so lange niemand etwas, ist Schluss
    hoechstens: float = 15.0   # längster Satz
    schwelle: float = 0.5      # ab dieser Wahrscheinlichkeit gilt ein Stück Ton als Sprache

    zeit: float = 0.0
    im_satz: bool = False
    fertig: bool = False
    _gesprochen: float = 0.0
    _ruhe: float = 0.0
    _satz: float = 0.0

    def weiter(self, sekunden: float, wahrscheinlich: float) -> str | None:
        """Ein Stück Ton weiter. Gibt einmal ANFANG zurück und am Schluss ENDE, NICHTS (niemand sprach) oder LANG."""
        if self.fertig:
            return None
        self.zeit += sekunden
        laut = wahrscheinlich >= self.schwelle
        if not self.im_satz:
            if laut:
                self._gesprochen += sekunden
                self._ruhe = 0.0
                if self._gesprochen >= self.anlauf:
                    self.im_satz = True
                    self._satz = self._gesprochen
                    return ANFANG
            else:
                self._ruhe += sekunden
                if self._ruhe >= 0.5:
                    self._gesprochen = 0.0
            if self.zeit >= self.warten:
                self.fertig = True
                return NICHTS
            return None
        self._satz += sekunden
        if laut:
            self._ruhe = 0.0
        else:
            self._ruhe += sekunden
            if self._ruhe >= self.stille and self._satz >= self.mindestens:
                self.fertig = True
                return ENDE
        if self._satz >= self.hoechstens:
            self.fertig = True
            return LANG
        return None


@dataclass
class Stuecke:
    """Zerlegt einen Satz an seinen Sprechpausen. So versteht Alfred schon, was gesagt ist, während noch gesprochen wird, und muss am
    Schluss nicht erst den ganzen Satz anhören: Das dauerte auf einem kleinen Rechner bei zehn Sekunden Ton sechs Sekunden.
    Reine Rechnung wie oben. Orte im Ton sind Bytes (16 Bit, 16 kHz)."""
    ruhe: float = 0.45         # so viel Stille trennt zwei Stücke. Kürzer als die Stille, die den Satz beendet: Das letzte ist dann schon verstanden
    kurz: float = 0.7          # weniger Stimme ist für sich allein schlecht zu verstehen („drei“): Das kommt noch einmal mit dem Stück davor
    rand: int = 9600           # 0,3 Sekunden Ton vor dem ersten Laut, damit kein Anfang fehlt

    nr: int = 0
    _von: int = 0
    _davor: int = 0
    _stimme: float = 0.0
    _still: float = 0.0

    def weiter(self, sekunden: float, laut: bool, bis: int) -> tuple[int, int, int] | None:
        """Ein Stück Ton weiter, `bis` ist sein Ende. Ist ein Stück fertig: seine Nummer, sein Anfang und sein Ende. Kommt dieselbe Nummer
        noch einmal, ersetzt sie die vorige."""
        if laut:
            if not self._stimme:
                self._von = max(self._von, bis - int(sekunden * 32000) - self.rand)
            self._stimme += sekunden
            self._still = 0.0
            return None
        self._still += sekunden
        if self._stimme < 0.1 or self._still < self.ruhe:
            return None
        if self._stimme < self.kurz and self.nr:
            self._von = self._davor
        else:
            self.nr += 1
        fertig = (self.nr, self._von, bis)
        self._davor, self._von, self._stimme = self._von, max(self._von, bis - self.rand), 0.0
        return fertig

    @property
    def offen(self) -> bool:
        """Kam nach dem letzten Stück noch Stimme? Dann fehlt etwas, und Alfred hört den ganzen Satz an."""
        return self._stimme >= 0.1
