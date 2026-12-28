import { CATALOG } from '../catalog/index.ts';
import {
  newDocument,
  NO_LABEL_OFFSETS,
  type Doc,
  type Wire,
  type WireEnd,
} from '../model/document.ts';

/**
 * The author's "Мультивибратор - 2" before the move (site document 5DRMH4WqDGs3, 2026-11-25):
 * a +V rail at y = 3000 with nodes over R3 and R4, LEDs VD1/VD2 and resistors R1/R2 in the outer
 * columns, nodes R1–C1–VT1 and R2–C2–VT2, R3/R4 to C1/C2 with slanted wires to the bases.
 * VD2's anode sits on the rail: the rail and the wire to +V both end on it.
 */
const PARTS = `YgRngx3jaR power-label - 17500 3000 0 0
HSZfqM_w0J led VD1 2500 3750 90 0
wr4LVI4LF9 led VD2 15500 3750 90 0
12ZZLU7sj_ resistor R1 2500 5500 90 0
6piacUYUQN resistor R2 15500 5500 90 0
OO_9VQP3aU resistor R3 6500 5000 90 0
7OdKVDcQqc resistor R4 11750 5000 90 0
NcmT4PfSAl npn VT1 2750 8500 0 1
u9WT6QIiud npn VT2 15250 8500 0 0
h5TOMhLHRz ground - 18750 11750 0 0
REbPFiQfiq cap-electrolytic C1 4250 6750 0 0
oUFEgDDLc3 cap-electrolytic C2 13750 6750 0 1`;

const NODES = `3QUBwe4fOS 11750 3000
X4DFShl9F7 2500 6750
oJBxM7z2sN 15500 6750
Y_00GS1UZu 6500 3000
e-BWaZ3DhB 15500 11500
e5xhpJkYrJ 11750 6750
TInPacbhXt 6500 6750`;

const WIRES = `RJPo5rZsa- P:HSZfqM_w0J.A N:Y_00GS1UZu
NYS9nI-3Hy N:Y_00GS1UZu N:3QUBwe4fOS
1nBFRk6c10 N:3QUBwe4fOS P:wr4LVI4LF9.A
19l3p1AeS9 P:wr4LVI4LF9.A P:YgRngx3jaR.p
trCuAX1vYR P:OO_9VQP3aU.1 N:Y_00GS1UZu
nHrmj1lZMg P:7OdKVDcQqc.1 N:3QUBwe4fOS
7Hs5Jv7MtH P:12ZZLU7sj_.2 N:X4DFShl9F7
PQW3I_bti2 N:X4DFShl9F7 P:NcmT4PfSAl.C
b-qim3OQv6 P:6piacUYUQN.2 N:oJBxM7z2sN
FWNifKeoLb N:oJBxM7z2sN P:u9WT6QIiud.C
TiOFCI6-ud P:NcmT4PfSAl.E N:e-BWaZ3DhB 2500,11500
-JXIxoBxV8 N:e-BWaZ3DhB P:u9WT6QIiud.E
dgeocnzV0Q P:h5TOMhLHRz.gnd N:e-BWaZ3DhB 18750,11500
YWVBBYt7Md P:REbPFiQfiq.+ N:X4DFShl9F7
lmOE3bEqoI P:REbPFiQfiq.- N:TInPacbhXt
-LlY0Ibf0G N:TInPacbhXt P:OO_9VQP3aU.2
VcB5j9XxBD P:oUFEgDDLc3.+ N:oJBxM7z2sN
eQE5CMLASl P:oUFEgDDLc3.- N:e5xhpJkYrJ
AEqcnnCWRM N:e5xhpJkYrJ P:7OdKVDcQqc.2
Kqe2Hex6Ew P:u9WT6QIiud.B N:TInPacbhXt 11750,8500
CVG9QLhggL P:NcmT4PfSAl.B N:e5xhpJkYrJ 6500,8500
sARGUNkr90 P:wr4LVI4LF9.K P:6piacUYUQN.1
0WmyZ9lmED P:HSZfqM_w0J.K P:12ZZLU7sj_.1`;

const rows = (s: string): string[][] => s.split('\n').map((l) => l.trim().split(' '));
const at = (r: string[], i: number): string => {
  const v = r[i];
  if (v === undefined) throw new Error(`fixture row ${r.join(' ')}`);
  return v;
};

function end(s: string): WireEnd {
  if (s.startsWith('N:')) return { kind: 'node', node: s.slice(2) };
  const [part = '', pin = ''] = s.slice(2).split('.');
  return { kind: 'pin', part, pin };
}

const symbols = Object.fromEntries(CATALOG.map((s) => [s.id, s]));

/** Part id by designator in the fixture. */
export const MV = {
  VD1: 'HSZfqM_w0J',
  VD2: 'wr4LVI4LF9',
  R1: '12ZZLU7sj_',
  R2: '6piacUYUQN',
  R3: 'OO_9VQP3aU',
  R4: '7OdKVDcQqc',
  VT1: 'NcmT4PfSAl',
  VT2: 'u9WT6QIiud',
  C1: 'REbPFiQfiq',
  C2: 'oUFEgDDLc3',
} as const;

export function multivibrator(): Doc {
  return {
    ...newDocument(),
    symbols,
    parts: rows(PARTS).map((r) => ({
      id: at(r, 0),
      symbol: at(r, 1),
      designator: at(r, 2) === '-' ? null : at(r, 2),
      x: Number(at(r, 3)),
      y: Number(at(r, 4)),
      rotation: Number(at(r, 5)) as 0 | 90,
      mirror: at(r, 6) === '1',
      value: '',
      labels: NO_LABEL_OFFSETS,
    })),
    nodes: rows(NODES).map((r) => ({
      id: at(r, 0),
      at: { x: Number(at(r, 1)), y: Number(at(r, 2)) },
    })),
    wires: rows(WIRES).map((r): Wire => ({
      id: at(r, 0),
      a: end(at(r, 1)),
      b: end(at(r, 2)),
      bends: (r[3] ?? '')
        .split(';')
        .filter(Boolean)
        .map((q) => {
          const [x = '', y = ''] = q.split(',');
          return { x: Number(x), y: Number(y) };
        }),
    })),
  };
}
