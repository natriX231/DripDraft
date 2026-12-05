// Built-in vector stickers. Each one has a silhouette (for the white die-cut border) and a painter.
import { DARK, P, TAU, circ, ell, starP } from './core/util.js';

interface StickerDef {
  k: string;
  /** default colour */
  c: string;
  sil: Path2D;
  paint(g: CanvasRenderingContext2D, c: string, sil: Path2D): void;
}

const highlight = (g: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  g.fillStyle = 'rgba(255,255,255,.5)';
  g.fill(circ(x, y, r));
};

const fillSil = (g: CanvasRenderingContext2D, c: string, sil: Path2D) => {
  g.fillStyle = c;
  g.fill(sil);
};

export const STICKERS: StickerDef[] = [
  {
    k: 'star',
    c: '#ffd400',
    sil: starP(82, 37, 5),
    paint(g, c, sil) {
      fillSil(g, c, sil);
      g.fillStyle = 'rgba(255,255,255,.45)';
      g.fill(starP(38, 17, 5));
    },
  },
  {
    k: 'heart',
    c: '#ff2e74',
    sil: P('M0 66 C-96 4 -76 -72 -22 -66 C-6 -64 0 -50 0 -44 C0 -50 6 -64 22 -66 C76 -72 96 4 0 66 Z'),
    paint(g, c, sil) {
      fillSil(g, c, sil);
      highlight(g, -38, -36, 14);
    },
  },
  {
    k: 'bolt',
    c: '#ffd400',
    sil: P('M18 -84 L-50 10 L-6 10 L-24 84 L54 -18 L8 -18 L34 -84 Z'),
    paint(g, c, sil) {
      fillSil(g, c, sil);
      g.lineWidth = 5;
      g.strokeStyle = DARK;
      g.stroke(sil);
    },
  },
  {
    k: 'flame',
    c: '#ff6a00',
    sil: P(
      'M0 -84 C32 -42 72 -20 58 30 C48 66 22 82 0 82 C-22 82 -52 66 -58 30 C-64 -6 -36 -22 -26 -52 C-14 -26 -4 -22 0 -84 Z',
    ),
    paint(g, c, sil) {
      fillSil(g, c, sil);
      g.fillStyle = '#ffd400';
      g.fill(P('M0 -8 C16 12 30 26 26 46 C21 66 9 74 0 74 C-10 74 -26 64 -26 46 C-26 26 -10 20 0 -8 Z'));
    },
  },
  {
    k: 'smile',
    c: '#ffd400',
    sil: circ(0, 0, 78),
    paint(g, c, sil) {
      fillSil(g, c, sil);
      const eyes = new Path2D();
      ell(eyes, -26, -18, 9, 15, 0);
      ell(eyes, 26, -18, 9, 15, 0);
      g.fillStyle = DARK;
      g.fill(eyes);
      g.lineWidth = 10;
      g.lineCap = 'round';
      g.strokeStyle = DARK;
      g.beginPath();
      g.arc(0, 6, 42, 0.2 * Math.PI, 0.8 * Math.PI);
      g.stroke();
    },
  },
  {
    k: 'flower',
    c: '#ff2e74',
    sil: (() => {
      const p = new Path2D();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        ell(p, Math.cos(a) * 44, Math.sin(a) * 44, 38, 24, a);
      }
      p.addPath(circ(0, 0, 30));
      return p;
    })(),
    paint(g, c, sil) {
      fillSil(g, c, sil);
      g.fillStyle = '#ffd400';
      g.fill(circ(0, 0, 27));
      highlight(g, -8, -9, 8);
    },
  },
  {
    k: 'eye',
    c: '#16b8f3',
    sil: P('M-86 0 Q0 -78 86 0 Q0 78 -86 0 Z'),
    paint(g, c, sil) {
      g.save();
      g.clip(sil);
      g.fillStyle = c;
      g.fill(circ(0, 0, 32));
      g.fillStyle = DARK;
      g.fill(circ(0, 0, 15));
      g.fillStyle = '#fff';
      g.fill(circ(-9, -10, 7));
      g.restore();
      g.lineWidth = 6;
      g.strokeStyle = DARK;
      g.stroke(sil);
    },
  },
  {
    k: 'drip',
    c: '#36d17a',
    sil: P(
      'M-72 -38 Q-72 -78 -30 -78 L36 -78 Q74 -78 74 -38 L74 14 Q74 32 60 32 Q48 32 48 48 L48 64 Q48 78 36 78 Q24 78 24 64 L24 42 Q24 30 12 30 Q0 30 0 42 L0 70 Q0 82 -12 82 Q-24 82 -24 70 L-24 40 Q-24 28 -36 28 Q-48 28 -48 40 L-48 48 Q-48 60 -60 60 Q-72 60 -72 48 Z',
    ),
    paint(g, c, sil) {
      fillSil(g, c, sil);
      highlight(g, -44, -52, 11);
    },
  },
  {
    k: 'wow',
    c: '#ffd400',
    sil: starP(86, 66, 14),
    paint(g, c, sil) {
      fillSil(g, c, sil);
      g.lineWidth = 5;
      g.strokeStyle = DARK;
      g.stroke(sil);
      g.save();
      g.rotate(-0.14);
      g.fillStyle = DARK;
      g.font = '900 34px Unbounded, Rubik, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('WOW!', 0, 3);
      g.restore();
    },
  },
  {
    k: 'check',
    c: '#ffffff',
    sil: circ(0, 0, 78),
    paint(g, c, sil) {
      g.save();
      g.clip(sil);
      g.fillStyle = c;
      g.fillRect(-80, -80, 160, 160);
      g.fillStyle = DARK;
      for (let i = 0; i < 6; i++)
        for (let j = 0; j < 6; j++) if ((i + j) % 2) g.fillRect(-78 + i * 26, -78 + j * 26, 26, 26);
      g.restore();
      g.lineWidth = 6;
      g.strokeStyle = DARK;
      g.stroke(sil);
    },
  },
  {
    k: 'cloud',
    c: '#8fd3ff',
    sil: (() => {
      const p = new Path2D();
      [
        [-40, 12, 36],
        [6, -18, 46],
        [46, 14, 34],
        [-62, 32, 24],
        [64, 34, 22],
      ].forEach(([x, y, r]) => p.addPath(circ(x, y, r)));
      p.rect(-62, 20, 126, 36);
      return p;
    })(),
    paint(g, c, sil) {
      fillSil(g, c, sil);
      highlight(g, -8, -36, 13);
    },
  },
  {
    k: 'planet',
    c: '#7b5cff',
    sil: (() => {
      const p = circ(0, 0, 56);
      ell(p, 0, 0, 96, 32, -0.35);
      return p;
    })(),
    paint(g, c) {
      const ring = (a: number, b: number) => {
        g.save();
        g.rotate(-0.35);
        g.lineWidth = 12;
        g.strokeStyle = '#ffd400';
        g.beginPath();
        g.ellipse(0, 0, 80, 22, 0, a, b);
        g.stroke();
        g.restore();
      };
      ring(Math.PI, TAU);
      g.fillStyle = c;
      g.fill(circ(0, 0, 52));
      highlight(g, -18, -22, 13);
      ring(0, Math.PI);
    },
  },
];

const BY_KEY = new Map(STICKERS.map((s) => [s.k, s]));

export const stickerColor = (k: string): string => BY_KEY.get(k)?.c ?? '#ffd400';

/** Draws a sticker centred at 0,0 (about 200×200 units) with its white die-cut border. */
export function drawSticker(g: CanvasRenderingContext2D, k: string, c: string): void {
  const s = BY_KEY.get(k) ?? STICKERS[0];
  g.save();
  g.lineJoin = 'round';
  g.lineWidth = 22;
  g.strokeStyle = 'rgba(0,0,0,.16)';
  g.stroke(s.sil);
  g.lineWidth = 16;
  g.strokeStyle = '#fff';
  g.stroke(s.sil);
  g.fillStyle = '#fff';
  g.fill(s.sil);
  s.paint(g, c, s.sil);
  g.restore();
}
