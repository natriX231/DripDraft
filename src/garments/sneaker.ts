// Sneaker models: low-top, high-top, slip-on. Outer side view; the inner side is its mirror.
import type { PartSpec, Painter, SideSpec } from '../core/types.js';
import { circ } from '../core/util.js';
import { dashed, folds, radial, vgrad } from './draw.js';

const MID = 'M128 598 L888 590 Q918 600 915 636 Q912 672 880 674 L140 674 Q120 668 121 636 Q122 606 128 598 Z';
const OUT = 'M140 664 L880 664 Q912 668 910 688 Q906 712 870 714 L170 714 Q130 712 126 690 Q124 668 140 664 Z';
const TOE = 'M760 600 L890 600 Q912 560 892 528 Q868 488 790 470 Q745 520 760 600 Z';
const PANEL =
  'M330 470 Q330 455 345 452 L545 430 Q560 428 568 440 L640 548 Q645 560 630 562 L410 575 Q395 576 390 565 Z';

type Lace = [number, number, number];

interface LacedModel {
  tongue: string;
  upper: string;
  heel: string;
  eyestay: string;
  collar: string;
  tab: string;
  patch?: string;
  laces: Lace[];
  eyelets: [number, number][];
  stitch: string[];
  label: { x: number; y: number };
  y0: number;
  ctrY: number;
}

const LOW: LacedModel = {
  tongue: 'M508 352 Q516 316 566 314 Q598 316 598 350 L596 412 L545 396 Z',
  upper:
    'M175 350 Q300 392 430 372 L520 345 L600 410 Q700 450 790 470 Q868 488 892 528 Q912 560 890 600 L132 605 Q150 450 175 350 Z',
  heel: 'M132 605 L330 603 Q335 500 290 430 Q250 380 182 372 Q150 450 132 605 Z',
  eyestay: 'M520 345 L600 410 Q700 450 790 470 L782 500 Q690 482 588 440 L508 372 Z',
  collar: 'M175 350 Q300 392 430 372 L520 345 L528 366 L436 395 Q300 418 180 377 Z',
  tab: 'M178 352 Q160 328 148 340 Q138 400 140 452 L157 450 Q160 400 178 352 Z',
  laces: [
    [540, 380, -0.87],
    [585, 418, -0.87],
    [640, 440, -1.27],
    [695, 457, -1.27],
    [750, 474, -1.27],
  ],
  eyelets: [
    [562, 410],
    [612, 439],
    [668, 457],
    [722, 473],
  ],
  stitch: [
    'M772 598 Q754 525 796 482',
    'M318 600 Q322 505 282 440 Q248 395 190 386',
    'M346 465 L548 444 L622 551 L412 563 Z',
    'M145 612 L880 604',
    'M150 650 L885 650',
  ],
  label: { x: 568, y: 334 },
  y0: 300,
  ctrY: 500,
};

const HIGH: LacedModel = {
  tongue: 'M445 212 Q450 168 492 166 Q530 168 532 210 L612 405 L600 410 L520 300 Z',
  upper:
    'M178 200 Q320 222 452 205 L520 300 L600 410 Q700 450 790 470 Q868 488 892 528 Q912 560 890 600 L132 605 Q140 400 178 200 Z',
  heel: 'M132 605 L330 603 Q335 500 300 420 Q260 330 180 300 Q145 450 132 605 Z',
  eyestay: 'M452 205 L520 300 L600 410 Q700 450 790 470 L782 500 Q690 482 588 440 L506 325 L436 225 Z',
  collar: 'M178 200 Q320 222 452 205 L446 230 Q320 248 180 226 Z',
  tab: 'M182 204 Q160 182 150 194 Q138 260 142 322 L160 320 Q162 262 182 204 Z',
  patch: 'M409 320 A44 44 0 1 0 321 320 A44 44 0 1 0 409 320 Z',
  laces: [
    [470, 252, -0.62],
    [500, 294, -0.62],
    [540, 350, -0.62],
    [580, 405, -0.62],
    [640, 440, -1.27],
    [695, 457, -1.27],
    [750, 474, -1.27],
  ],
  eyelets: [
    [477, 279],
    [512, 328],
    [552, 383],
    [605, 430],
    [665, 458],
    [719, 475],
  ],
  stitch: [
    'M772 598 Q754 525 796 482',
    'M318 600 Q322 505 292 428 Q256 340 186 312',
    'M346 465 L548 444 L622 551 L412 563 Z',
    'M145 612 L880 604',
    'M150 650 L885 650',
    'M400 320 A35 35 0 1 0 330 320 A35 35 0 1 0 400 320 Z',
  ],
  label: { x: 490, y: 190 },
  y0: 180,
  ctrY: 430,
};

const SLIP = {
  upper:
    'M175 380 Q320 420 470 400 Q560 395 640 430 Q720 455 790 470 Q868 488 892 528 Q912 560 890 600 L132 605 Q150 470 175 380 Z',
  vamp: 'M560 600 L890 600 Q912 560 892 528 Q868 488 790 470 Q720 455 640 430 Q600 470 580 520 Q565 560 560 600 Z',
  heel: 'M132 605 L300 603 Q305 520 270 460 Q235 412 180 402 Q150 490 132 605 Z',
  gore: 'M598 432 L640 430 Q622 452 606 476 Q596 456 598 432 Z',
  collar: 'M175 380 Q320 420 470 400 Q560 395 640 430 L634 450 Q560 418 470 422 Q320 442 178 404 Z',
  stripe: 'M136 572 L886 566 Q890 580 888 592 L134 598 Z',
  stitch: [
    'M572 598 Q575 540 600 492 Q616 462 636 446',
    'M182 414 Q320 452 470 432 Q556 428 628 460',
    'M290 600 Q296 520 262 466',
    'M140 568 L884 562',
    'M150 650 L885 650',
  ],
};

function lacesPath(list: Lace[]): Path2D {
  const p = new Path2D();
  list.forEach(([cx, cy, base], i) => {
    const a = base + (i % 2 ? 0.35 : -0.35);
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const pts = [
      [-23, -5.5],
      [23, -5.5],
      [23, 5.5],
      [-23, 5.5],
    ].map(([x, y]) => [cx + x * ca - y * sa, cy + x * sa + y * ca] as const);
    p.moveTo(pts[0][0], pts[0][1]);
    pts.slice(1).forEach(([x, y]) => p.lineTo(x, y));
    p.closePath();
  });
  return p;
}

const shade =
  (y0: number): Painter =>
  (g) => {
    g.globalCompositeOperation = 'multiply';
    vgrad(g, y0, 720, '#cbcbcb');
    folds(g, ['M705 455 Q725 505 752 540', 'M668 446 Q688 490 712 530']);
    radial(g, 140, 560, 120, 0.18);
    g.globalCompositeOperation = 'screen';
    radial(g, 825, 525, 120, 0.25, '255,255,255');
    radial(g, 330, 470, 220, 0.1, '255,255,255');
  };

const detail =
  (stitches: string[], eyelets: [number, number][] = []): Painter =>
  (g) => {
    g.save();
    g.lineWidth = 2;
    g.strokeStyle = 'rgba(0,0,0,.18)';
    for (let x = 172; x < 872; x += 22) {
      g.beginPath();
      g.moveTo(x, 690);
      g.lineTo(x, 708);
      g.stroke();
    }
    g.restore();
    dashed(g, stitches);
    g.fillStyle = 'rgba(0,0,0,.6)';
    eyelets.forEach(([x, y]) => g.fill(circ(x, y, 4.5)));
  };

export function sneakerSpec(type: string, side: string): SideSpec {
  const mirror = side === 'in';

  if (type === 'slip') {
    const parts: PartSpec[] = [
      { id: 'upper', d: SLIP.upper },
      { id: 'heel', d: SLIP.heel },
      { id: 'side', d: SLIP.stripe },
      { id: 'toe', d: SLIP.vamp },
      { id: 'eyestay', d: SLIP.gore },
      { id: 'collar', d: SLIP.collar },
      { id: 'mid', d: MID },
      { id: 'out', d: OUT },
    ];
    return {
      parts,
      clipD: [SLIP.upper, MID, OUT],
      mirror,
      ctr: { x: mirror ? 480 : 520, y: 500 },
      shade: shade(330),
      detail: detail(SLIP.stitch),
      label: null,
    };
  }

  const m = type === 'high' ? HIGH : LOW;
  const parts: PartSpec[] = [
    { id: 'tongue', d: m.tongue },
    { id: 'upper', d: m.upper },
    { id: 'heel', d: m.heel },
    { id: 'toe', d: TOE },
    { id: 'side', d: m.patch ? `${PANEL} ${m.patch}` : PANEL },
    { id: 'eyestay', d: m.eyestay },
    { id: 'collar', d: m.collar },
    { id: 'tab', d: m.tab },
    { id: 'laces', path: lacesPath(m.laces) },
    { id: 'mid', d: MID },
    { id: 'out', d: OUT },
  ];
  return {
    parts,
    clipD: [m.tongue, m.upper, MID, OUT],
    mirror,
    ctr: { x: mirror ? 480 : 520, y: m.ctrY },
    shade: shade(m.y0),
    detail: detail(m.stitch, m.eyelets),
    label: m.label,
  };
}
