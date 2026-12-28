# Liest die Aufteilung des Gerätespeichers und den Merkzettel (otadata): Wo liegen die beiden Plätze, von welchem startet es?
# Aufruf: platz.py TABELLE OTADATA
import struct, sys
tab = open(sys.argv[1], "rb").read(); ota = open(sys.argv[2], "rb").read()
plaetze = {}
for i in range(0, len(tab), 32):
    e = tab[i:i + 32]
    if len(e) < 32 or e[:2] != b"\xaa\x50": break
    typ, unter, ab, gross = e[2], e[3], *struct.unpack_from("<II", e, 4)
    name = e[12:28].split(b"\0")[0].decode()
    print(f"  {name:10} Art {typ}/{unter:#04x} ab {ab:#08x} Größe {gross:#08x}")
    if typ == 0 and 0x10 <= unter <= 0x1f: plaetze[unter - 0x10] = (ab, gross, name)
folgen = []
for i in (0, 0x1000):
    seq, = struct.unpack_from("<I", ota, i)
    folgen.append(None if seq in (0, 0xFFFFFFFF) else seq)
gueltig = [f for f in folgen if f is not None]
aktiv = (max(gueltig) - 1) % len(plaetze) if gueltig else 0
print(f"Zähler {folgen}: startet von Platz {aktiv} ({plaetze[aktiv][2]}), der andere ist Platz {1 - aktiv}")
print(f"AKTIV {plaetze[aktiv][0]:#x} {plaetze[aktiv][1]:#x}")
print(f"ANDERER {plaetze[1 - aktiv][0]:#x} {plaetze[1 - aktiv][1]:#x}")
