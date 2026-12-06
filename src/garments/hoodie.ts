// Hoodie models: pullover, zip-up, sweatshirt. Front and back views.
import type { Painter, SideSpec } from '../core/types.js';
import { P, circ, mirX } from '../core/util.js';
import { dashed, folds, radial, ribs, ribsIn, vgrad } from './draw.js';

const HB = (n: number) =>
  `M335 225 L245 255 Q150 380 112 560 L118 790 L200 796 L232 590 L262 470 L262 805 L738 805 L738 470 L768 590 L800 796 L882 790 L888 560 Q850 380 755 255 L665 225 Q500 ${n} 335 225 Z`;
const SWB = (n: number) =>
  `M380 205 L245 255 Q150 380 112 560 L118 790 L200 796 L232 590 L262 470 L262 805 L738 805 L738 470 L768 590 L800 796 L882 790 L888 560 Q850 380 755 255 L620 205 Q500 ${n} 380 205 Z`;
const HSL = 'M300 237 L245 255 Q150 380 112 560 L118 790 L200 796 L232 590 L262 470 Q268 340 300 237 Z';
const HCF = 'M117 748 L207 752 L200 796 L118 790 Z';
const HWB = 'M262 760 L738 760 L738 805 L262 805 Z';
const HHF =
  'M338 262 Q322 150 372 85 Q425 22 500 22 Q575 22 628 85 Q678 150 662 262 Q690 282 640 298 Q500 334 360 298 Q310 282 338 262 Z';
const HHB = 'M335 268 Q312 120 380 62 Q440 14 500 16 Q560 14 620 62 Q688 120 665 268 Q500 312 335 268 Z';
const HIN =
  'M428 178 C428 123 460 78 500 78 C540 78 572 123 572 178 C572 233 538 278 500 278 C462 278 428 233 428 178 Z';
const STR = 'M459 290 L471 290 L465 430 L453 430 Z M529 290 L541 290 L547 430 L535 430 Z';
const ZPK = 'M325 565 L482 565 L482 745 L298 745 Z';

const shade =
  (front: boolean, hood: boolean): Painter =>
  (g) => {
    g.globalCompositeOperation = 'multiply';
    vgrad(g, 90, 820, '#cdcdcd');
    folds(g, [
      'M130 640 Q170 628 222 648',
      'M128 705 Q165 690 210 712',
      'M870 640 Q830 628 778 648',
      'M872 705 Q835 690 790 712',
      'M330 470 Q350 600 320 740',
      'M670 470 Q650 600 680 740',
    ]);
    radial(g, 262, 470, 100, 0.22);
    radial(g, 738, 470, 100, 0.22);
    if (hood) radial(g, 500, front ? 300 : 290, 230, 0.22);
    g.globalCompositeOperation = 'screen';
    radial(g, 420, 420, 280, 0.12, '255,255,255');
  };

const ribbing: Painter = (g) => {
  ribs(g, 270, 730, 764, 802);
  ribsIn(g, HCF, 110, 210, 740, 800);
  ribsIn(g, mirX(HCF), 790, 890, 740, 800);
};

export function hoodieSpec(type: string, side: string): SideSpec {
  const front = side === 'front';
  const base = [
    { id: 'cL', ref: 'cuffs', d: HCF },
    { id: 'cR', ref: 'cuffs', d: mirX(HCF) },
    { id: 'band', d: HWB },
  ];

  if (type === 'sweat') {
    const o = SWB(front ? 275 : 230);
    const sl = HSL.replace('M300 237', 'M300 235');
    return {
      parts: [
        { id: 'body', d: o },
        { id: 'sL', ref: 'sleeves', d: sl },
        { id: 'sR', ref: 'sleeves', d: mirX(sl) },
        ...base,
        ...(front
          ? [{ id: 'neck', ref: 'body', dark: 0.32, nofill: true, d: 'M380 205 Q500 275 620 205 Q500 172 380 205 Z' }]
          : []),
        {
          id: 'collar',
          d: front
            ? 'M380 205 Q500 275 620 205 L642 213 Q500 305 358 213 Z'
            : 'M380 205 Q500 230 620 205 L638 216 Q500 250 362 216 Z',
        },
      ],
      clipD: [o],
      pa: front ? { x: 330, y: 300, w: 340, h: 400 } : { x: 320, y: 280, w: 360, h: 440 },
      shade: shade(front, false),
      detail: ribbing,
      label: front ? { x: 500, y: 200 } : null,
    };
  }

  const o = HB(front ? 300 : 250);
  const sleeves = [
    { id: 'sL', ref: 'sleeves', d: HSL },
    { id: 'sR', ref: 'sleeves', d: mirX(HSL) },
  ];

  if (!front) {
    return {
      parts: [{ id: 'body', d: o }, ...sleeves, ...base, { id: 'hood', d: HHB }],
      clipD: [o, HHB],
      pa: { x: 320, y: 340, w: 360, h: 390 },
      shade: shade(false, true),
      detail: (g) => {
        ribbing(g);
        dashed(g, ['M500 20 Q506 160 500 302'], 0.32);
      },
    };
  }

  const zip = type === 'zip';
  return {
    parts: [
      { id: 'body', d: o },
      ...sleeves,
      ...base,
      { id: 'pocket', d: zip ? `${ZPK} ${mirX(ZPK)}` : 'M345 565 L655 565 L700 742 L300 742 Z' },
      { id: 'hood', d: HHF },
      { id: 'hin', ref: 'hood', dark: 0.45, nofill: true, d: HIN },
      ...(zip ? [{ id: 'zip', d: 'M492 300 L508 300 L508 805 L492 805 Z' }] : []),
      { id: 'strings', d: STR },
    ],
    clipD: [o, HHF],
    pa: zip ? { x: 300, y: 330, w: 175, h: 200 } : { x: 350, y: 330, w: 300, h: 215 },
    shade: shade(true, true),
    label: { x: 500, y: 196 },
    detail: (g) => {
      ribbing(g);
      g.lineWidth = 5;
      g.strokeStyle = 'rgba(0,0,0,.3)';
      g.stroke(P(zip ? 'M325 565 L298 745 M675 565 L702 745' : 'M345 565 L300 742 M655 565 L700 742'));
      dashed(g, [zip ? 'M330 576 L478 576 M522 576 L670 576' : 'M352 576 L648 576']);
      if (zip) {
        g.save();
        g.strokeStyle = 'rgba(0,0,0,.35)';
        g.lineWidth = 1.5;
        for (let y = 306; y < 802; y += 7) {
          g.beginPath();
          g.moveTo(493, y);
          g.lineTo(507, y);
          g.stroke();
        }
        g.fillStyle = '#bdbdbd';
        g.fillRect(494, 300, 12, 32);
        g.fillStyle = 'rgba(0,0,0,.4)';
        g.fillRect(497, 320, 6, 8);
        g.restore();
      }
      g.fillStyle = '#d6d6d6';
      g.fillRect(451, 428, 14, 22);
      g.fillRect(535, 428, 14, 22);
      g.fillStyle = 'rgba(0,0,0,.55)';
      g.fill(circ(465, 292, 5));
      g.fill(circ(535, 292, 5));
    },
  };
}
