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
