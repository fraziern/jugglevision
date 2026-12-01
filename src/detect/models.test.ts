import { describe, expect, it } from 'vitest';
import {
  availableModels,
  ballClassIds,
  ballColorOf,
  defaultModelId,
  detectorModels,
  findModel,
  isBallClass,
  modelForBackend,
  modelUrl,
  privateModels,
} from './models';

const coco = { id: 'yolo26n-320', inputSizePx: 320, classes: 'coco' } as const;
const ball = {
  id: 'ball-416',
  inputSizePx: 416,
  classes: 'ballColors',
  private: true,
  wasmModelId: 'ball-320',
} as const;

describe('models', () => {
  it('starts on the ball model in dev, the pretrained yolo26n-320 in a build', () => {
    expect(defaultModelId(availableModels(true))).toBe('ball-416');
    expect(defaultModelId(availableModels(false))).toBe('yolo26n-320');
  });

  it('runs the WASM variant of the ball model on WASM only', () => {
    const models = availableModels(true);
    expect(modelForBackend(ball, 'wasm', models).id).toBe('ball-320');
    expect(modelForBackend(ball, 'webgpu', models).id).toBe('ball-416');
    expect(modelForBackend(coco, 'wasm', models)).toBe(coco);
    expect(modelForBackend(ball, 'wasm', [ball]).id).toBe('ball-416'); // variant not offered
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
