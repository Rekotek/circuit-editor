# Circuit cards for young electronics makers

[Русская версия](README.ru.md)

I teach electronics to children, starting from age 6. I design the circuits for my course myself, and I built this editor to draw them, print them and let the children draw their own.

I have run clubs in electrical circuits and Arduino programming for three years. The course is still growing: for the students who are growing up with it, I plan a next stage with ESP32 and FPGA.

![Printed card: a blinking light with an NE555 timer and two LEDs](docs/images/card-blinking-leds.png)

*A card from the editor: two LEDs that blink in turn. The question on the left asks: "What changes if you replace C1 with 100 µF?"*

## Why I made it

The course goes from simple circuits to complex ones, and the children learn why each circuit works. For that I need many small drawings: a circuit to build today, or a circuit with a deliberate mistake.

The editors I tried were awkward for this. They had too much on the screen, and their thin lines were hard for a small child to see on paper. I needed large symbols, thick lines, a sheet that prints at its true size, and text in Russian or Latvian.

## How we use it

- **Find the mistake.** I give a child a printed circuit and ask: what is wrong here, and how do we fix it?
- **From breadboard to soldering.** The child has already built the device on a breadboard. Now they solder it, with the card next to them.
- **Draw your own.** The child draws a circuit and works out whether it is correct and how it works.
- **Come back to it.** Paper gets lost. A circuit on the site is still there.

![Printed card in Latvian: a battery, a switch, a resistor and an LED, with a mistake to find](docs/images/card-find-mistake.png)

*A card in Latvian, with thicker lines and larger parts: "Find the mistake. We turn on the switch, but the LED does not light up. Why?"*

<details>
<summary>Show the answer</summary>

The LED is the wrong way round. Current can pass through it only in the direction of the triangle, from plus to minus. Here the triangle points towards the plus of the battery. Turn the LED around, and it lights up.

</details>

## Then the children wanted it too

I made the editor for myself. Then one of my students saw it and wanted to draw circuits too. By then we had reached microchips, and the child sat and drew with real persistence. Now students can have their own accounts, keep their circuits there, and share them for others to view and copy.

![The editor: parts on the left, the card in the middle, sheet settings on the right](docs/images/editor.png)

## What it does

- Adjustable line thickness, part size and text size
- A5 cards, or two copies on one A4 sheet to cut
- A student version with the values left blank to fill in
- Parts from a battery and a lamp to the NE555, logic chips, ATtiny85, Arduino and ESP32
- Standard GOST symbols, so children learn to read real schematics

The editor runs at [schemes.scriptorium.cc](https://schemes.scriptorium.cc). Only my students and I have accounts there. The interface is in Russian.

## My other teaching tools

- [FPGA SIM](https://github.com/Rekotek/fpga-sim): a browser simulator of FPGA boards for a Verilog course
- [LED Matrix 8×8 Editor](https://github.com/Rekotek/led-matrix-editor): children draw a picture and get the code for an Arduino LED matrix ([try it](https://rekotek.github.io/led-matrix-editor/))
- [FPGA at hand](https://github.com/Rekotek/fpga-helper): a handbook for students who move from Arduino to FPGA ([open it](https://fpga-helper.vercel.app), in Russian)
- [ESP32 at hand](https://github.com/Rekotek/esp32-helper): a handbook for the ESP32-S3 board with an interactive pin map ([open it](https://esp32-helper.vercel.app), in Russian)
- [Arduino quiz](https://arduino-quiz.vercel.app): a practice site for my Arduino students

## For developers

TypeScript, React and SVG in the browser; a Cloudflare Worker with a D1 database on the server; PDF files made with pdf-lib.

```
npm ci
npm run dev
```

The project documents are in Russian: start with [`README.ru.md`](README.ru.md).

## License

MIT, see [`LICENSE`](LICENSE). The Noto Sans fonts in `assets/fonts/` are under the SIL Open Font License (`assets/fonts/OFL.txt`).
