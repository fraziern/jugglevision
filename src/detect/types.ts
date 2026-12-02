/** Axis-aligned box: corners in pixels of whichever space the caller says (input or video). */
export interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Detection {
  box: Box;
  score: number;
  classId: number;
  /** The color of the pixels in the box, when the detector looked (the worker does, off the main thread). */
  color?: ColorSample;
}

/** COCO class ids used by the pretrained models (training/README.md). */
export const cocoClass = { person: 0, sportsBall: 32 } as const;

/** One box's color: hue in degrees [0, 360), saturation and value in [0, 1] (see track/color.ts). */
export interface ColorSample {
  hueDeg: number;
  saturation: number;
  value: number;
  /** How many pixels it is made of (a weak sample has few). */
  pixels: number;
}
