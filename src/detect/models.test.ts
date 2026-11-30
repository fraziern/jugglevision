import { describe, expect, it } from 'vitest';
import { defaultModelId, detectorModels, findModel, modelUrl } from './models';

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

  it('builds URLs under the Vite base path, with or without a trailing slash', () => {
    const model = { id: 'yolo26n-320', inputSizePx: 320 };
    expect(modelUrl('/', model)).toBe('/models/yolo26n-320.onnx');
    expect(modelUrl('/juggle/', model)).toBe('/juggle/models/yolo26n-320.onnx');
    expect(modelUrl('/juggle', model)).toBe('/juggle/models/yolo26n-320.onnx');
  });
});
