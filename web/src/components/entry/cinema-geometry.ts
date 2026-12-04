import { ExtrudeGeometry } from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
// The supplied vectors remain the authority for both the 3D model and fallback.
export function createLogoParts(
  source: string,
  {
    depth,
    bevel,
    centerX,
    centerY,
  }: { depth: number; bevel: number; centerX: number; centerY: number },
) {
  const parts = [];
  for (const path of new SVGLoader().parse(source).paths) {
    for (const shape of path.toShapes()) {
      const geometry = new ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: true,
        bevelSegments: 3,
        steps: 1,
        bevelSize: bevel,
        bevelThickness: bevel,
        curveSegments: 12,
      });
      geometry.translate(-centerX, -centerY, -depth / 2);
      parts.push(geometry);
    }
  }
  return parts;
}

// Exit-beat camera push, as a fraction of the approach distance.
//
// The wide-viewport beat pushes the camera 53% closer so the logo fills
// the frame as the film fades. On narrow viewports the fit is
// aspect-driven (fit = 4.4 / (tan(18°) × aspect)), so the same push drives
// the wordmark (~7.2 units wide) past the frame edges: on a 390×844 phone
// the visible width at full exit would be 3.8 units, the wordmark 189% of
// the frame — cut off on both sides while the film fades over the sign-in
// form ("cut off or jumbled", beta Dec 1). Capping the push at 0.08 keeps
// the visible width at 7.45 units, so the wordmark stays inside the frame
// while a small push-in remains.
export function exitPushForAspect(aspect: number): number {
  // tan(18°): half of the cinema camera's 36° field of view.
  const aspectDriven = 4.4 / (Math.tan(Math.PI / 10) * aspect) > 9.6;
  return aspectDriven ? 0.08 : 0.53;
}
