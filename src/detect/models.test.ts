import { describe, expect, it } from 'vitest';
import {
  availableModels,
  ballClassIds,
  ballColorOf,
  defaultModelId,
  detectorModels,
  findModel,
  isBallClass,
  modelUrl,
  privateModels,
} from './models';

const coco = { id: 'yolo26n-320', inputSizePx: 320, classes: 'coco' } as const;
const ball = { id: 'ball-416', inputSizePx: 416, classes: 'ballColors', private: true } as const;

describe('models', () => {
  it('the default model exists', () => {
    expect(findModel(defaultModelId)).toBeDefined();
  });

  it('lists the four exported models with their input sizes', () => {
    expect(detectorModels.map((m) => `${m.id}:${String(m.inputSizePx)}`)).toEqual([
      'yolo26n-320:320',
      'yolo26n-416:416',
      'yolo11n-320:320',
      'yolo11n-416:416',
    ]);
  });

  it('offers the private fine-tuned model only on the dev server', () => {
    expect(availableModels(false)).toEqual(detectorModels);
    expect(availableModels(true).map((m) => m.id)).toEqual([
      ...detectorModels.map((m) => m.id),
      'ball-416',
      'ball-320',
    ]);
    expect(privateModels.every((m) => m.private === true)).toBe(true);
    expect(findModel('ball-416')).toBeUndefined(); // not in the public list
    expect(findModel('ball-416', availableModels(true))).toEqual(ball);
  });

  it('builds URLs under the Vite base path, with or without a trailing slash', () => {
    expect(modelUrl('/', coco)).toBe('/models/yolo26n-320.onnx');
    expect(modelUrl('/juggle/', coco)).toBe('/juggle/models/yolo26n-320.onnx');
    expect(modelUrl('/juggle', coco)).toBe('/juggle/models/yolo26n-320.onnx');
    expect(modelUrl('/', ball)).toBe('/fixtures-private/models/ball-416.onnx');
  });

  it('knows which class ids are balls, and their colors', () => {
    expect(ballClassIds(coco)).toEqual([32]);
    expect(ballClassIds(ball)).toBeNull();
    expect(isBallClass(coco, 32)).toBe(true);
    expect(isBallClass(coco, 0)).toBe(false);
    expect([0, 1, 2, 3, 4].map((id) => isBallClass(ball, id))).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    expect([0, 1, 2, 3, 4].map((id) => ballColorOf(ball, id))).toEqual([
      'red',
      'green',
      'blue',
      'unknown',
      null,
    ]);
    expect(ballColorOf(coco, 32)).toBeNull();
  });
});
