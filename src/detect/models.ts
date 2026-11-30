/** Models exported by training/export.py into public/models/ (training/README.md). */
export interface DetectorModel {
  id: string;
  inputSizePx: number;
}

export const detectorModels: readonly DetectorModel[] = [
  { id: 'yolo26n-320', inputSizePx: 320 },
  { id: 'yolo26n-416', inputSizePx: 416 },
  { id: 'yolo11n-320', inputSizePx: 320 },
  { id: 'yolo11n-416', inputSizePx: 416 },
];

/** Until the step 1.4 benchmark picks one: NMS-free and the cheaper input size. */
export const defaultModelId = 'yolo26n-320';

export function findModel(id: string): DetectorModel | undefined {
  return detectorModels.find((m) => m.id === id);
}

/** Same-origin URL, honouring Vite's base path so subpath deployments work. */
export function modelUrl(baseUrl: string, model: DetectorModel): string {
  return `${baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`}models/${model.id}.onnx`;
}
