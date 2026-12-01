import { cocoClass } from './types';

/**
 * What a model's class ids mean: COCO (pretrained, balls are class 32 'sports ball') or our
 * fine-tuned ball colors (training/build_dataset.py order, every class is a ball).
 */
export type ModelClasses = 'coco' | 'ballColors';

export interface DetectorModel {
  id: string;
  inputSizePx: number;
  classes: ModelClasses;
  /**
   * Trained on private footage (SPEC D12): served from fixtures-private/models/ by the dev
   * server only, so no build ships it until the weights are published (SPEC 4.4).
   */
  private?: boolean;
}

/** Class order of the fine-tuned ball models (training/train.py writes it to ball-<S>.json). */
export const ballColorNames = ['red', 'green', 'blue', 'unknown'] as const;

/** Models exported by training/export.py into public/models/ (training/README.md). */
export const detectorModels: readonly DetectorModel[] = [
  { id: 'yolo26n-320', inputSizePx: 320, classes: 'coco' },
  { id: 'yolo26n-416', inputSizePx: 416, classes: 'coco' },
  { id: 'yolo11n-320', inputSizePx: 320, classes: 'coco' },
  { id: 'yolo11n-416', inputSizePx: 416, classes: 'coco' },
];

/**
 * Fine-tuned by training/train.py (SPEC 4.3); dev only until published. Empty in a build, so
 * Rollup drops even the name and path (import.meta.env.DEV is a build-time constant).
 */
export const privateModels: readonly DetectorModel[] = import.meta.env.DEV
  ? [
      { id: 'ball-416', inputSizePx: 416, classes: 'ballColors', private: true },
      { id: 'ball-320', inputSizePx: 320, classes: 'ballColors', private: true },
    ]
  : [];

/** The models a build can offer: private ones only on the dev server. */
export function availableModels(dev: boolean): readonly DetectorModel[] {
  return dev ? [...detectorModels, ...privateModels] : detectorModels;
}

/** Until the step 1.4 benchmark picks one: NMS-free and the cheaper input size. */
export const defaultModelId = 'yolo26n-320';

export function findModel(
  id: string,
  models: readonly DetectorModel[] = detectorModels,
): DetectorModel | undefined {
  return models.find((m) => m.id === id);
}

/** Same-origin URL, honoring Vite's base path so subpath deployments work. */
export function modelUrl(baseUrl: string, model: DetectorModel): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const dir = model.private === true ? 'fixtures-private/models' : 'models';
  return `${base}${dir}/${model.id}.onnx`;
}

/** Class ids to keep for "balls only": COCO sports ball, or every class of a ball model. */
export function ballClassIds(model: DetectorModel): readonly number[] | null {
  return model.classes === 'coco' ? [cocoClass.sportsBall] : null;
}

export function isBallClass(model: DetectorModel, classId: number): boolean {
  return model.classes === 'coco'
    ? classId === cocoClass.sportsBall
    : classId < ballColorNames.length;
}

/** The ball color a ball model names, or null (COCO models, unknown ids). */
export function ballColorOf(
  model: DetectorModel,
  classId: number,
): (typeof ballColorNames)[number] | null {
  return model.classes === 'ballColors' ? (ballColorNames[classId] ?? null) : null;
}
