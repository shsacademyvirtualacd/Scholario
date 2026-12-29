/** Keep a fixed overlay in the visual viewport as mobile browser chrome moves. */
export type DrawerViewport = { top:number; left:number; width:number; height:number };
export function drawerViewportBounds(viewport: {offsetTop:number;offsetLeft:number;width:number;height:number} | null | undefined,
  fallback: {width:number;height:number}): DrawerViewport | null {
  const visible = viewport && [viewport.offsetTop,viewport.offsetLeft,viewport.width,viewport.height].every(Number.isFinite)
    && viewport.width > 0 && viewport.height > 0;
  const width=visible?viewport.width:fallback.width, height=visible?viewport.height:fallback.height;
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return null;
  const top=visible?Math.max(0,viewport.offsetTop):0, left=visible?Math.max(0,viewport.offsetLeft):0;
  // Round the bottom/right outward to avoid sub-pixel gaps at fractional zoom.
  return {top:Math.floor(top),left:Math.floor(left),width:Math.ceil(left+width)-Math.floor(left),height:Math.ceil(top+height)-Math.floor(top)};
}

export function drawerSwipeIntent(dx:number,dy:number):'vertical'|'close'|'pending' {
  if(dy>15&&dy>Math.abs(dx))return 'vertical';
  if(dx>50&&dx>dy*1.5)return 'close';
  return 'pending';
}
