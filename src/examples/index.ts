import type { Doc } from '../model/document.ts';
import { Builder, tee } from './builder.ts';

/**
 * The three example cards of stage 4 (SPEC §7). Part values are the agent's choice, not the
 * author's: see docs/PROGRESS.md, stage 4.
 */

/**
 * Astable NE555: two LEDs light in turn, about 1.5 times a second. Drawn the way the author
 * draws the timer: R2 stands right beside it between pin 7 and pins 6, 2; RESET is tied to the
 * supply at the top; CONT goes to ground through a small capacitor.
 */
export function flasherDoc(): Doc {
  return (
    new Builder()
      .title('Мигалка на NE555', 'Два светодиода мигают по очереди')
      .part('DA1', 'ic-ne555', 10000, 7000)
      .part('GB1', 'battery-pack', 2500, 9000, 90, '9 В')
      .part('VP1', 'power-label', 2500, 7500, 0, '+9V')
      .part('G1', 'ground', 2500, 10500)
      .wire('VP1.p', 'GB1.+')
      .wire('GB1.-', 'G1.gnd')
      // Timing chain: R1, R2, C1 from +9V to ground, in one column beside the timer.
      .part('VP2', 'power-label', 6000, 2500, 0, '+9V')
      .part('R1', 'resistor', 6000, 4000, 90, '1к')
      .part('R2', 'resistor', 6000, 6750, 90, '47к')
      // Mirrored and turned: «+» stays on top, the value goes to the right.
      .part('C1', 'cap-electrolytic', 6000, 10000, 270, '10мк', true)
      .part('G2', 'ground', 6000, 11000)
      .wire('VP2.p', 'R1.1')
      .wire('R1.2', 'R2.1')
      .wire('R2.2', 'C1.+')
      .wire('C1.-', 'G2.gnd')
      // DIS above R2; THRES and TRIG below it, on the capacitor.
      .wire('DA1.7', tee(6000, 5500))
      .wire('DA1.6', tee(6000, 8000))
      .wire('DA1.2', tee(6000, 8500))
      // Supply; RESET is tied to it.
      .part('VP3', 'power-label', 8500, 3250, 0, '+9V')
      .wire('VP3.p', 'DA1.8')
      .wire('DA1.4', tee(8500, 3500), [9750, 3500])
      .part('G3', 'ground', 9500, 12500)
      .wire('DA1.1', 'G3.gnd')
      // CONT goes to ground through a small capacitor.
      .part('C2', 'cap', 10750, 11500, 90, '10н')
      .part('G4', 'ground', 10750, 12500)
      .wire('DA1.5', 'C2.1')
      .wire('C2.2', 'G4.gnd')
      // Output: VD1 lights when OUT is high, VD2 when it is low.
      .part('VP4', 'power-label', 15000, 2750, 0, '+9V')
      .part('R3', 'resistor', 15000, 8250, 90, '330')
      .part('VD1', 'led', 15000, 10250, 90)
      .part('R4', 'resistor', 15000, 4250, 90, '330')
      .part('VD2', 'led', 15000, 6250, 90)
      .part('G5', 'ground', 15000, 11500)
      .wire('VP4.p', 'R4.1')
      .wire('R4.2', 'VD2.A')
      .wire('DA1.3', 'VD2.K')
      .wire('VD2.K', 'R3.1')
      .wire('R3.2', 'VD1.A')
      .wire('VD1.K', 'G5.gnd')
      .bom(16750, 3000, 3250)
      .text(1000, 3000, 3250, 3500, 'Что изменится, если C1 заменить на 100 мкФ?').doc
  );
}

/** Two T-branches and one node put on a crossing by hand (SPEC §2.4). */
export function branchesDoc(): Doc {
  return (
    new Builder()
      .title('Ответвления и узел', 'Точка на схеме — провода соединены')
      .part('GB1', 'battery-pack', 3000, 8000, 90)
      .part('SA1', 'switch-spst', 6000, 5000)
      .part('HL1', 'lamp', 9500, 8000, 90)
      .part('HL2', 'lamp', 16000, 8000, 90)
      .wire('GB1.+', 'SA1.1', [3000, 5000])
      .wire('SA1.2', 'HL2.1', [16000, 5000])
      .wire('HL2.2', 'GB1.-', [16000, 12000], [3000, 12000])
      // Two T-branches: the first lamp between the two rails.
      .wire('HL1.1', tee(9500, 5000))
      .wire('HL1.2', tee(9500, 12000))
      // A wire that crosses the top rail; the node tool then joins the four branches.
      .part('R1', 'resistor', 13000, 7000, 90, '220')
      .part('VD1', 'led', 13000, 9250, 90)
      .part('G1', 'ground', 13000, 10500)
      .part('PV1', 'voltmeter', 15500, 3000)
      .part('G2', 'ground', 17500, 3500)
      .part('G3', 'ground', 2000, 9500)
      .wire('R1.1', 'PV1.+', [13000, 3000])
      .junction(13000, 5000)
      .wire('R1.2', 'VD1.A')
      .wire('VD1.K', 'G1.gnd')
      .wire('PV1.-', 'G2.gnd', [17500, 3000])
      .wire('GB1.-', 'G3.gnd', [2000, 9000])
      .bom(5000, 6750, 3500).doc
  );
}

/** ATtiny85 with an LED on PB0 and a button on PB1 (internal pull-up); R2 holds RESET high. */
export function attinyDoc(): Doc {
  return (
    new Builder()
      .title('ATtiny85: светодиод и кнопка', 'Кнопка включает светодиод')
      .part('DD1', 'ic-attiny85', 9000, 7500)
      .part('VP1', 'power-label', 7750, 4000, 0, '+5V')
      .part('G1', 'ground', 9000, 10750)
      .wire('VP1.p', 'DD1.8')
      .wire('DD1.4', 'G1.gnd')
      // PB0 drives the LED through R1.
      .part('R1', 'resistor', 13500, 6500, 0, '330')
      // RESET is held high through R2.
      .part('VP2', 'power-label', 5500, 3750, 0, '+5V')
      .part('R2', 'resistor', 5500, 5250, 90, '10к')
      .wire('VP2.p', 'R2.1')
      .wire('R2.2', 'DD1.1', [5500, 6500])
      .part('VD1', 'led', 16500, 8000, 90)
      .part('G2', 'ground', 16500, 9250)
      .wire('DD1.5', 'R1.1')
      .wire('R1.2', 'VD1.A', [16500, 6500])
      .wire('VD1.K', 'G2.gnd')
      // PB1 reads the button: pressed — the pin is at ground.
      .part('SB1', 'button-no', 13500, 9000, 90)
      .part('G3', 'ground', 13500, 10250)
      .wire('DD1.6', 'SB1.1', [11750, 7000], [11750, 7750], [13500, 7750])
      .wire('SB1.2', 'G3.gnd')
      .bom(1250, 7500, 3750)
      .text(1000, 12250, 12000, 1500, 'Что делает кнопка? Почему у светодиода есть резистор R1?')
      .doc
  );
}

export interface Example {
  /** Fixed id of the document in the starting data. */
  readonly id: string;
  /** File name in examples/. */
  readonly file: string;
  /** Theme of the starting data (migrations/0001_init.sql). */
  readonly themeId: string;
  readonly build: () => Doc;
}

export const EXAMPLES: readonly Example[] = [
  {
    id: 'example-ne555-flasher',
    file: 'ne555-flasher',
    themeId: 'theme-timers',
    build: flasherDoc,
  },
  {
    id: 'example-branches-node',
    file: 'branches-and-node',
    themeId: 'theme-basics',
    build: branchesDoc,
  },
  { id: 'example-attiny85', file: 'attiny85-led-button', themeId: 'theme-mcu', build: attinyDoc },
];
