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
}

/** COCO class ids used by the pretrained models (training/README.md). */
export const cocoClass = { person: 0, sportsBall: 32 } as const;
