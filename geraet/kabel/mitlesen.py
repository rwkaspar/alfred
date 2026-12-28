# Liest mit Uhrzeit mit, was das Sprachgerät über das Kabel meldet. Die Steuerleitungen bleiben, wie sie sind: Sonst startet das Gerät neu.
# Aufruf: mitlesen.py /dev/ttyACM0 SEKUNDEN
import re, sys, time, serial
s = serial.Serial(sys.argv[1], 115200, timeout=0.3)
ende = time.time() + float(sys.argv[2]); rest = b""
while time.time() < ende:
    rest += s.read(8192)
    while b"\n" in rest:
        zeile, rest = rest.split(b"\n", 1)
        text = re.sub(r"\x1b\[[0-9;]*m", "", zeile.decode("utf-8", "replace")).rstrip()
        if text: print(time.strftime("%H:%M:%S"), text, flush=True)
s.close()
