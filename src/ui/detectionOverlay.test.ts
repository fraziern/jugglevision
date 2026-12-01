import { describe, expect, it } from 'vitest';
import { detectionColor } from './detectionOverlay';

const coco = { id: 'yolo26n-320', inputSizePx: 320, classes: 'coco' } as const;
const ball = { id: 'ball-416', inputSizePx: 416, classes: 'ballColors' } as const;

describe('detectionColor', () => {
  it('draws a ball model box in the color it names', () => {
    expect([0, 1, 2, 3].map((id) => detectionColor(ball, id))).toEqual([
      '#ff4d4d',
      '#4dff6a',
      '#4da3ff',
      '#ffffff',
    ]);
  });

  it('draws COCO balls green and other classes amber', () => {
    expect(detectionColor(coco, 32)).toBe('#39ff14');
    expect(detectionColor(coco, 0)).toBe('#ffb020');
    expect(detectionColor(ball, 7)).toBe('#ffb020');
    expect(detectionColor(null, 32)).toBe('#ffb020');
  });
});
