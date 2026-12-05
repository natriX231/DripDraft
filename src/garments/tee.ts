// T-shirt models: classic, oversized, long sleeve, tank top. Front and back views.
import type { Painter, SideSpec } from '../core/types.js';
import { mirX } from '../core/util.js';
import { dashed, folds, radial, ribsIn, vgrad } from './draw.js';

const TEE = (n: number) =>
  `M380 170 Q500 ${n} 620 170 L770 210 L905 335 L820 430 L748 372 L752 862 Q500 885 248 862 L252 372 L180 430 L95 335 L230 210 Z`;
const TSL = 'M282 196 L230 210 L95 335 L180 430 L252 372 Q262 290 282 196 Z';
const TEEL = (n: number) =>
  `M380 170 Q500 ${n} 620 170 L770 210 Q850 330 905 560 L925 790 L850 805 L810 590 L748 380 L752 862 Q500 885 248 862 L252 380 L190 590 L150 805 L75 790 L95 560 Q150 330 230 210 Z`;
const TLS = 'M282 196 L230 210 Q150 330 95 560 L75 790 L150 805 L190 590 L252 380 Q262 290 282 196 Z';
const TLC = 'M78 762 L156 772 L150 805 L75 790 Z';
const TEEO = (n: number) =>
  `M385 165 Q500 ${n} 615 165 L800 205 L935 390 L840 470 L770 400 L782 885 Q500 905 218 885 L230 400 L160 470 L65 390 L200 205 Z`;
const TOS = 'M215 202 L200 205 L65 390 L160 470 L230 400 Q220 300 215 202 Z';
const TEET = (n: number) =>
  `M395 150 Q500 ${n} 605 150 L680 160 Q690 300 760 380 L752 862 Q500 885 248 862 L240 380 Q310 300 320 160 Z`;
const TARM = 'M320 160 Q310 300 240 380 L257 384 Q328 306 337 162 Z';

const shade =
  (foldList: string[], arms: [number, number][]): Painter =>
  (g) => {
    g.globalCompositeOperation = 'multiply';
    vgrad(g, 150, 900, '#d4d4d4');
    folds(g, foldList);
    arms.forEach(([x, y]) => radial(g, x, y, 110, 0.22));
    g.globalCompositeOperation = 'screen';
    radial(g, 430, 330, 300, 0.13, '255,255,255');
  };

const CLASSIC_FOLDS = [
  'M300 560 Q340 700 318 850',
  'M700 520 Q665 690 702 850',
  'M150 362 Q185 385 214 418',
  'M850 362 Q815 385 786 418',
];

export function teeSpec(type: string, side: string): SideSpec {
  const back = side === 'back';

  if (type === 'oversize') {
    const o = TEEO(back ? 192 : 240);
    return {
      parts: [
        { id: 'body', d: o },
        { id: 'sL', ref: 'sleeves', d: TOS },
        { id: 'sR', ref: 'sleeves', d: mirX(TOS) },
        {
          id: 'neck',
          ref: 'body',
          dark: 0.3,
          nofill: true,
          d: back ? 'M385 165 Q500 145 615 165 Q500 192 385 165 Z' : 'M385 165 Q500 240 615 165 Q500 135 385 165 Z',
        },
        {
          id: 'collar',
          d: back
            ? 'M385 165 Q500 192 615 165 L631 175 Q500 210 369 175 Z'
            : 'M385 165 Q500 240 615 165 L635 169 Q500 266 365 169 Z',
        },
      ],
      clipD: [o],
      pa: back ? { x: 310, y: 250, w: 380, h: 520 } : { x: 330, y: 280, w: 340, h: 450 },
      shade: shade(
        [
          'M310 560 Q350 720 330 870',
          'M690 540 Q655 700 690 870',
          'M115 360 Q150 390 180 425',
          'M885 360 Q850 390 820 425',
        ],
        [
          [232, 400],
          [768, 400],
        ],
      ),
      detail: (g) =>
        dashed(g, [
          'M222 866 Q500 886 778 866',
          'M75 378 L170 458',
          'M925 378 L830 458',
          back ? 'M371 177 Q500 208 629 177' : 'M376 170 Q500 254 624 170',
        ]),
      label: back ? null : { x: 500, y: 168 },
    };
  }

  if (type === 'tank') {
    const o = TEET(back ? 220 : 300);
    return {
      parts: [
        { id: 'body', d: o },
        ...(back
          ? []
          : [{ id: 'neck', ref: 'body', dark: 0.3, nofill: true, d: 'M395 150 Q500 300 605 150 Q500 220 395 150 Z' }]),
        {
          id: 'collar',
          d:
            (back
              ? 'M395 150 Q500 220 605 150 L620 155 Q500 245 380 155 Z '
              : 'M395 150 Q500 300 605 150 L622 152 Q500 330 378 152 Z ') +
            TARM +
            ' ' +
            mirX(TARM),
        },
      ],
      clipD: [o],
      pa: back ? { x: 330, y: 240, w: 340, h: 500 } : { x: 345, y: 290, w: 310, h: 430 },
      shade: shade(
        ['M320 560 Q350 700 330 850', 'M680 540 Q650 690 680 850'],
        [
          [245, 390],
          [755, 390],
        ],
      ),
      detail: (g) => dashed(g, ['M250 842 Q500 864 750 842']),
      label: back ? null : { x: 500, y: 202 },
    };
  }

  const long = type === 'long';
  const o = (long ? TEEL : TEE)(back ? 195 : 245);
  const sl = long ? TLS : TSL;
  return {
    parts: [
      { id: 'body', d: o },
      { id: 'sL', ref: 'sleeves', d: sl },
      { id: 'sR', ref: 'sleeves', d: mirX(sl) },
      ...(long
        ? [
            { id: 'cL', ref: 'cuffs', d: TLC },
            { id: 'cR', ref: 'cuffs', d: mirX(TLC) },
          ]
        : []),
      {
        id: 'neck',
        ref: 'body',
        dark: 0.3,
        nofill: true,
        d: back ? 'M380 170 Q500 150 620 170 Q500 195 380 170 Z' : 'M380 170 Q500 245 620 170 Q500 140 380 170 Z',
      },
      {
        id: 'collar',
        d: back
          ? 'M380 170 Q500 195 620 170 L636 181 Q500 213 364 181 Z'
          : 'M380 170 Q500 245 620 170 L640 176 Q500 272 360 176 Z',
      },
    ],
    clipD: [o],
    pa: back ? { x: 320, y: 250, w: 360, h: 500 } : { x: 340, y: 290, w: 320, h: 420 },
    shade: shade(
      long
        ? [
            'M300 560 Q340 700 318 850',
            'M700 520 Q665 690 702 850',
            'M110 600 Q140 612 178 600',
            'M100 690 Q135 702 168 688',
            'M890 600 Q860 612 822 600',
            'M900 690 Q865 702 832 688',
          ]
        : CLASSIC_FOLDS,
      [
        [255, 385],
        [745, 385],
      ],
    ),
    detail: (g) => {
      dashed(g, [
        'M250 842 Q500 864 750 842',
        back ? 'M366 182 Q500 214 634 182' : 'M372 175 Q500 258 628 175',
        ...(long ? [] : ['M107 324 L192 419', 'M893 324 L808 419']),
      ]);
      if (long) {
        ribsIn(g, TLC, 70, 160, 755, 810);
        ribsIn(g, mirX(TLC), 840, 930, 755, 810);
      }
    },
    label: back ? null : { x: 500, y: 178 },
  };
}
