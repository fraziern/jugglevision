# Research Report: Real-Time Ball Tracking, Trajectory Estimation & Visualization in Computer Vision

This report synthesizes key computer vision architectures, mathematical models, 3D reconstruction frameworks, and visualization strategies for tracking fast-moving sports balls, calculating real-time 3D parabolic trajectories, and rendering motion graphics.

---

## 📄 Research & Academic Papers

| #   | Title                                                                                                                                                                  | Source                     | Date |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ---- |
| 1   | [TrackNet: A Deep Learning Network for Tracking High-speed and Tiny Objects in Sports Applications](https://arxiv.org/abs/1907.03698)                                  | arXiv / IEEE               | 2019 |
| 2   | [Where Is The Ball: 3D Ball Trajectory Estimation From 2D Monocular Tracking](https://where-is-the-ball.github.io/)                                                    | CVPR 2025                  | 2025 |
| 3   | [TrackNetV4: Enhancing Fast Sports Object Tracking with Motion Attention Maps](https://time.griffith.edu.au/paper-sites/tracknet-v4/)                                  | Griffith University / CVPR | 2024 |
| 4   | [TT3D: Table Tennis 3D Reconstruction and Trajectory Modeling](https://arxiv.org/html/2504.10035v1)                                                                    | arXiv                      | 2025 |
| 5   | [Tennis Ball Tracking: 3D Trajectory Estimation using Smartphone Videos](https://web.stanford.edu/class/ee367/Winter2018/fazio_fisher_fujinami_ee367_win18_report.pdf) | Stanford University        | 2018 |

**(1)** Introduces TrackNet, a convolutional encoder-decoder network generating heatmap probability maps across consecutive video frames to pinpoint high-speed, tiny objects (tennis balls, shuttlecocks) despite motion blur.
**(2)** Proposes an LSTM-based 3D trajectory estimation framework from 2D monocular tracking, using canonical plane-point representations and reprojection consistency constraints.
**(3)** Enhances TrackNet with motion-aware attention layers and frame-differencing prompts for tracking fast-moving balls under occlusion and complex lighting.
**(4)** Reconstructs full 3D table tennis ball trajectories and infers ball spin from broadcast videos by combining camera calibration, physics-based bounce modeling, and reprojection error minimization.
**(5)** Combines multi-camera stereo geometry, camera calibration, Hough transforms, and Kalman state estimation to compute 3D trajectories and ball speeds.

---

## 🔧 Technical Guides & Systems Implementation

| #   | Title                                                                                                                                                                                  | Source                     | Date |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ---- |
| 1   | [Enhancing Ball Trajectory Prediction Using Vision AI](https://www.ultralytics.com/blog/enhancing-ball-trajectory-prediction-using-vision-ai)                                          | Ultralytics                | 2024 |
| 2   | [Ball Trajectory Tracking in Sports Broadcast Videos Using AWS ML](https://aws.amazon.com/blogs/media/ball-trajectory-tracking-in-sports-broadcast-videos-using-aws-machine-learning/) | AWS Media Blog             | 2023 |
| 3   | [Ball Tracking in Sports with Computer Vision](https://roboflow.com/blog/tracking-ball-sports-computer-vision)                                                                         | Roboflow                   | 2024 |
| 4   | [Hawk-Eye and High-Speed Multi-Camera Trajectory Tracking](https://www.stemmer-imaging.com/en/solutions/applications/sport)                                                            | STEMMER Imaging / Hawk-Eye | 2023 |

**(1)** Outlines detection pipelines (YOLOv8/11), object tracking algorithms (ByteTrack), state estimation (Kalman Filters), and parabolic curve fitting for real-time path prediction.
**(2)** Details end-to-end cloud pipeline using TrackNet for video frame slicing, heatmap generation, continuous tracklet linking, and trajectory smoothing.
**(3)** Explains visual challenges in tracking small/fast objects, image slicing techniques (SAHI), anomaly handling, and motion trail rendering using Supervision annotators.
**(4)** Describes multi-camera synchronized triangulation systems (Hawk-Eye) operating at high frame rates to generate millimeter-accurate 3D paths for line calls and height graphics.

---

## Key Computational Strategies Across Literature

- **Frame-Heatmap Deep Learning**: Moving beyond traditional bounding-box detectors (which fail on blurry, sub-pixel, or high-speed balls), models like TrackNet use encoder-decoder architectures with consecutive frame inputs (e.g., 3-5 frames) to output pixel heatmap probability distributions.
- **2D-to-3D Inference & Camera Calibration**: Single-camera setups rely on planar homography, camera intrinsic/extrinsic parameters, and relative-absolute spatial encoding (or height regression) to convert 2D pixel coordinates to 3D world space.
- **Physics-Constrained Parabolic Fitting**: Incorporating classical motion equations ($z(t) = z_0 + v_{z0}t - \frac{1}{2}gt^2$), air drag parameters, and bounce dynamics constrains Kalman Filter state estimates and minimizes reprojection errors across noisy or occluded frames.
- **Real-Time AR & Height Overlays**: Combining multi-view triangulation or monocular 3D tracking with real-time graphic engines (e.g., Unity/OpenGL/supervision annotators) enables rendering projected landing spots, dynamic color-coded height curves, and parabolic arc visualizations.

---

_Research conducted on 2026-12-02._
