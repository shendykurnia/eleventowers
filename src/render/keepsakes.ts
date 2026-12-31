// The things that come out of weekly crates, drawn standing on the lobby floor.
// Each fits a cell and is about as tall as a person. The second time round they are gold.

import type { Graphics } from 'pixi.js';
import type { KeepsakeId } from '../sim/weekly';

const GOLD = 0xe8b22e;
const DARK_GOLD = 0xa8741a;

export function drawKeepsake(g: Graphics, id: KeepsakeId, x: number, golden: boolean): void {
  const main = (color: number) => (golden ? GOLD : color);
  const trim = (color: number) => (golden ? DARK_GOLD : color);
  const y = -3;
  switch (id) {
    case 'fishTank':
      g.rect(x - 8, y - 4, 16, 4).fill(trim(0x4a3626));
      g.rect(x - 8.5, y - 14, 17, 10).fill(main(0x2f3f66));
      g.rect(x - 7.5, y - 13, 15, 8).fill(0x58b8e0);
      g.ellipse(x - 2.5, y - 9.5, 2.4, 1.5).fill(0xff8a3d);
      g.poly([x - 4.6, y - 9.5, x - 6.6, y - 11, x - 6.6, y - 8]).fill(0xff8a3d);
      g.ellipse(x + 4, y - 7.2, 1.8, 1.1).fill(0xffe36b);
      break;
    case 'cat':
      g.ellipse(x, y - 1.6, 9, 2.4).fill(trim(0xa2414f));
      g.ellipse(x + 1, y - 4.4, 6, 3.4).fill(main(0x565d70));
      g.circle(x - 5, y - 4.6, 2.9).fill(main(0x565d70));
      g.poly([x - 7.6, y - 6.2, x - 7, y - 9.2, x - 5.2, y - 7.2]).fill(main(0x565d70));
      g.poly([x - 4.6, y - 7.2, x - 3, y - 9.2, x - 2.4, y - 6.2]).fill(main(0x565d70));
      g.moveTo(x + 6.6, y - 3).quadraticCurveTo(x + 9.5, y - 7.5, x + 5.5, y - 8.4).stroke({ width: 1.7, color: main(0x565d70) });
      break;
    case 'piano':
      g.rect(x - 9, y - 13, 18, 8).fill(main(0x3a2a20));
      g.rect(x - 10, y - 6, 20, 2.6).fill(0xf6efe0);
      for (let i = 0; i < 6; i++) g.rect(x - 8.4 + i * 3.1, y - 6, 1.3, 1.5).fill(0x1b2745);
      g.rect(x - 9, y - 3.6, 2, 3.6).fill(trim(0x2a1d15));
      g.rect(x + 7, y - 3.6, 2, 3.6).fill(trim(0x2a1d15));
      break;
    case 'clock':
      g.rect(x - 4, y - 17, 8, 17).fill(main(0x7a4a2a));
      g.poly([x - 5, y - 17, x, y - 20, x + 5, y - 17]).fill(trim(0x5a3418));
      g.circle(x, y - 13, 2.9).fill(0xf6efe0);
      g.moveTo(x, y - 13).lineTo(x, y - 15).moveTo(x, y - 13).lineTo(x + 1.5, y - 12.4).stroke({ width: 0.7, color: 0x1b2745 });
      g.rect(x - 2, y - 8.6, 4, 6.6).fill(trim(0x3d2412));
      g.circle(x + 0.6, y - 4, 1.2).fill(0xf6b94b);
      break;
    case 'gumball':
      g.rect(x - 4, y - 6, 8, 6).fill(main(0xd8433f));
      g.circle(x, y - 10.5, 5).fill(0xdff1fb);
      [[-2, -9, 0xff7a6b], [1.6, -8.6, 0x4fd1b5], [0, -11.4, 0xf6b94b], [-2.6, -11.8, 0xc49bff], [2.6, -11.6, 0x5b8def]].forEach(([dx, dy, c]) => g.circle(x + dx, y + dy, 1.25).fill(c));
      g.rect(x - 2.6, y - 16.6, 5.2, 1.9).fill(main(0xd8433f));
      g.rect(x - 1, y - 3.6, 2, 1.6).fill(trim(0x7a1f1d));
      break;
    case 'globe':
      g.rect(x - 4.5, y - 1.6, 9, 1.6).fill(trim(0x6f4a26));
      g.rect(x - 0.8, y - 5, 1.6, 4).fill(trim(0x6f4a26));
      g.circle(x, y - 9.6, 5.4).fill(main(0x3f8fd2));
      g.ellipse(x - 1.8, y - 11, 2.3, 1.7).fill(trim(0x6fbf73));
      g.ellipse(x + 2.2, y - 7.8, 1.8, 2.1).fill(trim(0x6fbf73));
      break;
    case 'palm':
      g.poly([x - 4, y - 5, x + 4, y - 5, x + 3, y, x - 3, y]).fill(trim(0xb8693a));
      g.rect(x - 0.9, y - 13, 1.8, 8).fill(0x7a5a3c);
      for (const [dx, dy] of [[-7, -11], [-5.5, -16], [0, -18], [5.5, -16], [7, -11]]) {
        g.moveTo(x, y - 13).quadraticCurveTo(x + dx * 0.6, y + dy - 1.5, x + dx, y + dy).stroke({ width: 2.2, color: main(0x2f8f55), cap: 'round' });
      }
      break;
    case 'train':
      g.rect(x - 10, y - 0.9, 20, 0.9).fill(trim(0x6f4a26));
      g.rect(x - 9, y - 8, 6, 6).fill(main(0x3f8fd2));
      g.rect(x - 2, y - 6.6, 9.5, 4.6).fill(main(0xd8433f));
      g.rect(x - 2, y - 10, 4.2, 4).fill(main(0xd8433f));
      g.rect(x + 4.4, y - 9.6, 2, 3.2).fill(trim(0x1b2745));
      for (const dx of [-7.6, -4.4, -0.4, 3, 6]) g.circle(x + dx, y - 1.8, 1.3).fill(0x1b2745);
      break;
  }
}
