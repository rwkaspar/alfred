# The board on a Raspberry Pi

[Deutsch](README.de.md)

The board runs as a permanent display on a Raspberry Pi with a touch screen. Alfred himself stays on his machine, the Raspberry only shows the
page `/fokus`.

**Status:** tested on 8 December 2026 on a Raspberry Pi 4 (8 GB) with an ANMITE 14" touch display (1920×1200), Raspberry Pi OS Trixie, labwc 0.20,
Chromium 156. After switching on, the board comes up by itself in full screen, and outside the times you set, the display turns off after the idle
time.

## Setup

1. Write Raspberry Pi OS (64-bit) **with desktop** to the memory card (Raspberry Pi Imager). Enter user, Wi-Fi and SSH right there in the Imager.
2. Connect the display: HDMI for the picture, USB for touch. The display needs its own power supply, the Raspberry Pi 4 doesn't provide enough
   power over USB.
3. On Alfred's machine, open the board's door for your home network (once) and get the address:

   ```bash
   echo 'BRETT_TUER=0.0.0.0' >> ~/.config/alfred/env && scripts/dc up -d worker
   scripts/alfred brett        # shows the address with the key
   ```

   The board's door (port 3099) only shows the board, and only with the key from the address. The setup page and everything else are not
   reachable there. If you prefer to have the Raspberry in your tailnet, use Alfred's main door instead: `http://100.64.0.10:3098`.
4. Copy `einrichten.sh` to the Raspberry and run it there (don't forget the quotes):

   ```bash
   bash einrichten.sh 'http://192.168.178.20:3099/fokus?schluessel=…'
   bash einrichten.sh --weg                                   # remove it again
   ```

5. `sudo reboot`.
6. On the display, tap the settings at the bottom right and set when it should be on. (This also works on Alfred's setup page, on the card for the
   display.)

## How it behaves

- After switching on, the Raspberry logs in by itself and shows the board in full screen. If Alfred can't be reached yet, it waits and tries again
  every five seconds.
- In kiosk mode (`?kiosk=1`) there is no mouse pointer, no links to the outside and no text field.
- When the display is on is stored in Alfred and can be set right on the display (settings at the bottom right, everything with your finger) or on
  the setup page: one time for weekdays, one for the weekend, each can also be off. The Raspberry checks this every 30 seconds, so a change applies
  almost immediately.
- During these times the display stays on. Outside of them the page turns black after the idle time you set, and 20 seconds later the Raspberry
  turns off the display's light. One tap wakes both, but checks nothing off. Only the second tap counts. When the next period starts, the display
  comes back on by itself.
- The Raspberry itself keeps running (about 3 watts). Only then can it react to a tap and turn on by itself in the morning. A Raspberry Pi 4 can't
  switch itself on at a given time.
- When Alfred provides a new version of the page, the board reloads it by itself.

## If something is wrong

| What you see | What it usually is |
|---|---|
| The display turns off and right back on ("No Signal") | Add ` vc4.force_hotplug=1` at the end of the line in `/boot/firmware/cmdline.txt` and reboot |
| The display stays dark after a tap | Check whether the display still passes on touches in standby. If not, set both periods in Alfred to 00:00 to 23:59, then the display always stays on |
| Taps land in the wrong place | Raspberry Pi OS recognizes one display and one touch device by itself. Otherwise add the line `<touch deviceName="" mapToOutput="HDMI-A-1" mouseEmulation="yes" />` to `~/.config/labwc/rc.xml` (name of the output: `wlr-randr`) |
| The desktop is visible briefly before the board appears | Normal. The browser covers it |
| A window of Raspberry Pi OS covers the board (updates) | Close it once with a mouse or your finger |
