export type Bounds={left:number;right:number;top:number;bottom:number};
/** Layout rectangles include controls and bubbles, not just the mascot picture. */
export function overlapsRegistration(overlay:Bounds, control:Bounds, gap=6):boolean {
  return overlay.right+gap>control.left && overlay.left-gap<control.right &&
    overlay.bottom+gap>control.top && overlay.top-gap<control.bottom;
}
export const REGISTRATION_CTA_SELECTOR='a[href*="/register"],a[href*="/enrollment/compare"],a[href*="/login"],#hero-get-started-btn,#hero-signin-btn,[data-enrollment-cta],#landing-apk-download-btn';
