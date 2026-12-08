# OBD Dash

A round dashboard for your car, with a phone app to control it.

```
 car OBD-II port
      │
  ELM327 (Bluetooth LE) ◄── BLE ──  ESP32-C3 Super Mini ── SPI ──► 1.28" round GC9A01 (240×240)
                                          ▲
                                          │ BLE ("OBD-Dash")
                                     phone app (Flutter)
```

* The **ESP32-C3** connects to the ELM327, reads values from the car and draws them on the round screen.
* The **phone** connects to the ESP32-C3. You can see live values, pick a theme, choose which values the display shows, find and select the OBD adapter, and read or clear trouble codes.
* Settings are saved on the ESP32, so the display keeps working without the phone.

## Features (v1.3)

| Area | What you get |
|---|---|
| **Display** | Start-up animation, QR setup screen, 4 layouts × 6 colour themes, shift light (fills green→red, flashes at the shift point), speed warning, warning line for out-of-range values, auto-sleep when the engine is off |
| **Performance** | 0–20/40/60/80/100…200 km/h, 0–60 mph, 1/8 mile, 1/4 mile and 1000 m with trap speed, splits every 20 km/h, rolling 20–40 / 40–60 / 60–100 / 80–120 / 100–150 / 100–200, braking 100–0 with distance, live km/h/s and G, estimated power and a power-vs-RPM curve, best times and history. Results also appear on the round display |
| **Diagnostics** | Stored, pending and permanent codes with plain-English descriptions, freeze frame, emissions readiness ("will it pass?"), VIN and ECU calibration ID |
| **Live values** | 32 values: the original 20 plus fuel and rail pressure, O2 sensors, catalyst temp, EGR, distance since codes cleared / with the check-engine light on, torque, odometer (newer cars), pedal |
| **Trips** | Automatic recording with GPS map coloured by speed, graphs of any value, CSV export, trip computer (distance, average speed, fuel used, L/100 km, cost) |
| **Alerts** | Phone notifications for overheating, weak battery or alternator not charging, new fault codes, low fuel |
| **Manual gearbox** | Gear indicator (works out the gear from RPM ÷ speed, learns your ratios while you drive or calibrates in a minute), shift-up / lugging hints, rev-match RPM for the next gear down, "Gear" layout with big gear number and RPM sweep |
| **Wireless updates** | The app checks GitHub for a new version. It updates itself, then sends new display firmware over Bluetooth. The phone needs internet; the display needs nothing |
| **Multiple displays** | One *main* display talks to the car; up to 3 *extra* displays get their values from it, each with its own theme and values |
| **Website** | [abdu11ahkhan.github.io/obd-dash](https://abdu11ahkhan.github.io/obd-dash/): download page plus a browser version (live values, display settings, fault codes, display updates). Works on iPhone with the free Bluefy browser |

How fast the timers sample: in performance mode the display polls only speed (plus RPM), timestamps each sample on the ESP32 and interpolates the exact crossing point between samples. Expect 10–25 samples/s with a BLE ELM327.

## ⚠️ Your ELM327 must be *Bluetooth LE*

The ESP32-C3 supports **only Bluetooth Low Energy**. It cannot connect to "Classic" Bluetooth ELM327 adapters. These are most of the cheap blue/black ones that pair with PIN `1234`/`0000` and show up as "OBDII" in your phone's Bluetooth settings.

What works: adapters sold as **BLE / Bluetooth 4.0 / iOS-compatible**. Examples: Vgate iCar Pro BLE, Veepeak OBDCheck BLE / BLE+, vLinker MC+/FS BLE, Konnwei KW902 BLE, and most "iOS & Android" clones.
Quick test: if the adapter works with an **iPhone** OBD app, it's BLE. iPhones can't use Classic SPP adapters.

If you already own a Classic adapter, the options are (1) buy a BLE one (~$15–30), (2) a WiFi ELM327 (the firmware would need a WiFi client instead of BLE), or (3) an ESP32 *original/WROOM* board, which has Classic Bluetooth.

## Hardware

| GC9A01 pin | ESP32-C3 Super Mini |
|---|---|
| VCC | 3V3 |
| GND | GND |
| SCK | GPIO4 |
| SDA / MOSI | GPIO6 |
| CS | GPIO7 |
| DC | GPIO10 |
| RST | GPIO3 |
| BL (if present) | 3V3 |

Pins are set in [firmware/src/config.h](firmware/src/config.h).
**Power in the car:** use a USB car charger, or a 12 V→5 V buck converter into the Super Mini's 5V pin. The OBD port's pin 16 is always-on 12 V, so the display stays on when the car is off unless you power it from a switched socket.

## Firmware (PlatformIO)

```bash
cd firmware
pio run -t upload        # build + flash (hold BOOT, tap RESET if upload won't start)
pio device monitor       # logs at 115200
```

On first boot the display scans and auto-connects to the adapter named **`OBDBLE`** (set by `PREFERRED_ADAPTER_NAME` in `config.h`). If that isn't found it falls back to anything that looks like an OBD adapter ("OBD", "ELM", "vLink", "Veepeak", "iCar"…) and connects to the strongest one. You can also pick one by hand in the app (**Car → Find adapters → Use**).

## Phone app (Flutter)

**Download (Android):** https://github.com/abdu11ahkhan/obd-dash/releases/latest/download/obd-dash.apk
The display shows this link as a QR code after the start-up animation, until a phone has connected once. It shows it again whenever no adapter is found and no phone is connected. Change the link with `APP_DOWNLOAD_URL` in `config.h`.

To publish a new app version: `flutter build apk --release --split-per-abi`, then upload `app-arm64-v8a-release.apk` as `obd-dash.apk` to a new GitHub release.

```bash
cd app
flutter run              # Android or iOS device (BLE does not work in emulators)
```

* **Live**: tiles for every value on the display plus your *watch list* (up to 8 extra values).
* **Display**: theme presets (tap one), layout (Gauge / Dual / Quad / Minimal), the value in each slot, colour, accent, brightness, metric/imperial. The round preview shows the result. Tap **Send to display**.
* **Car**: adapter status, find/select adapter, read/clear trouble codes.

The app uses `flutter_blue_plus`, which is free for personal and non-profit use (`License.nonprofit` in the code). Commercial use needs a paid licence.

## Values available

Battery (adapter), RPM, speed, coolant, engine load, throttle, intake temp, MAP, boost (MAP − baro), MAF, timing, fuel level, fuel rate, oil temp, ambient temp, ECU voltage, baro, short- and long-term fuel trim, run time.
Values the car doesn't support show as `--` and are marked in the app.
To add one, add a line to `PIDS[]` in [firmware/src/pids.cpp](firmware/src/pids.cpp) **and** `kPids` in [app/lib/models/pids.dart](app/lib/models/pids.dart).

## Adding a theme

* Colours: add a `Palette` to [firmware/src/themes.h](firmware/src/themes.h) and the same entry, at the same index, to `kPalettes` in [app/lib/models/themes.dart](app/lib/models/themes.dart).
* Presets (palette + layout + values) only live in the app: add to `kPresets`.

## BLE protocol (phone ↔ display)

Service `7a1e0001-3c2b-4d5e-9f10-0b0d0a5e0001`, characteristics `7a1e000N-…`:

| N | Name | Props | Content |
|---|---|---|---|
| 2 | live | notify | `{"s":4,"v":{"0C":2350,"0D":64,"RV":14.1}}`, 4×/s, metric. `s` = OBD state 0 idle, 1 scanning, 2 connecting, 3 init, 4 ready, 5 no ECU, 6 error |
| 3 | config | read/write | `{"th":0,"ly":0,"p":["0C","0D","",""],"w":["05"],"ac":0,"br":200,"u":0}` |
| 4 | cmd | write | `{"c":"scan"}`, `{"c":"use","a":"aa:bb:..","t":0,"n":"OBDII"}`, `{"c":"forget"}`, `{"c":"reconnect"}`, `{"c":"dtc"}`, `{"c":"clr"}`, `{"c":"info"}` |
| 5 | event | notify | `scan`, `dtc`, `info`, `cfg`: tells the app to re-read that characteristic |
| 6 | scan | read | `[{"n":"OBDII","a":"..","t":0,"r":-60,"o":true}]` |
| 7 | dtc | read | `{"ok":true,"codes":["P0133"]}` |
| 8 | info | read | `{"fw":"1.0.0","name":"..","addr":"..","proto":"ISO 15765-4 (CAN 11/500)","sup":"BE3FA813...","ecu":true}` |

Firmware 1.2+ also has `9` ff (read: freeze frame) and `a` ota (write: firmware image chunks after `{"c":"ota_begin","size":N,"md5":".."}`, finished by `{"c":"ota_end"}`; events `ota:ready`, `ota:ok`, `ota:err:<why>`). Extra displays (1.3+) subscribe to the main display's `live` and send `{"c":"need","p":"0C0D05","g":1}` every 5 s with the values they show.

## Multiple displays

1. Flash every display with the same firmware.
2. Connect the app to the second display, open **Display → Multiple displays**, and choose **Extra**. It restarts as `OBD-Dash-XXXX`.
3. It finds the main `OBD-Dash` display by itself. Connect to it any time to choose its own theme and values.

## Updating

* **Phone + display**: open the app, tap the update icon (top right). The app updates itself; **Update display** sends the new firmware over Bluetooth (about 2–4 minutes, ignition on).
* **Without the app**: open the website, connect, and use the **Update** tab.
* Firmware older than 1.2 needs one USB flash (`pio run -t upload`), because 1.2 changed the flash layout to hold two firmware copies.
* **Publishing a release** (for the maintainer): bump `version:` in `app/pubspec.yaml` and `FW_VERSION` in `firmware/src/config.h`, then run `python tools/release.py "what's new"`. It builds everything, makes a GitHub release and updates the website. Keep `~/.android/debug.keystore` backed up, because the APK is signed with it and Android only installs updates signed with the same key.

## Troubleshooting

* **Display keeps restarting (brownout)**: the Super Mini's 3.3 V regulator is weak. Firmware 1.3 runs the CPU at 80 MHz to help. If it still happens, solder a 47–100 µF capacitor between 3V3 and GND, and use a good USB cable or car charger.

* **Display says "NO ADAPTER FOUND"**: the adapter is Classic Bluetooth, or it's asleep. Many adapters sleep when the car has been off a while. Start the car.
* **"IGNITION OFF?"**: the adapter is connected but the ECU isn't answering. Turn the ignition on.
* **White/blank screen**: check wiring. Try `LCD_INVERT false` or a lower `LCD_SPI_HZ`.
* **Colours inverted**: flip `LCD_INVERT`.
