import test from 'node:test';
import assert from 'node:assert/strict';
import {drawerViewportBounds,drawerSwipeIntent} from '../src/lib/drawerViewport';
import {readFileSync} from 'node:fs';

test('mobile toolbar collapse expands both layers to the new visual viewport',()=>{
 const fallback={width:390,height:793};
 const before=drawerViewportBounds({offsetTop:0,offsetLeft:0,width:390,height:741},fallback);
 const after=drawerViewportBounds({offsetTop:0,offsetLeft:0,width:390,height:793},fallback);
 assert.deepEqual(before,{left:0,top:0,width:390,height:741});
 assert.deepEqual(after,{left:0,top:0,width:390,height:793});
 assert.equal(after!.height-before!.height,52);
});
test('visual viewport offsets and fractional heights leave no uncovered edge',()=>{
 assert.deepEqual(drawerViewportBounds({offsetTop:12.4,offsetLeft:2.1,width:390.2,height:760.8},{width:400,height:810}),{top:12,left:2,width:391,height:762});
 assert.deepEqual(drawerViewportBounds(undefined,{width:360,height:750}),{top:0,left:0,width:360,height:750});
 assert.deepEqual(drawerViewportBounds({offsetTop:0,offsetLeft:0,width:0,height:0},{width:360,height:750}),{top:0,left:0,width:360,height:750});
 assert.equal(drawerViewportBounds(null,{width:0,height:0}),null);
});
test('vertical/diagonal menu scroll is not a close swipe; deliberate left swipe still works',()=>{
 for(const [dx,dy] of [[0,80],[55,90],[-60,2],[60,60],[50,0]])assert.notEqual(drawerSwipeIntent(dx,dy),'close');
 assert.equal(drawerSwipeIntent(8,30),'vertical');assert.equal(drawerSwipeIntent(90,10),'close');
});
test('all three portal roles share one body-level viewport with scroll containment, resize observation and focus-safe restoration',()=>{
 const source=readFileSync('src/components/common/PortalDrawer.tsx','utf8');
 const css=readFileSync('src/components/common/dashboardFloatingAlerts.css','utf8');
 for(const name of ['admin/AdminShell','student/StudentShell','teacher/TeacherShell'])assert.match(readFileSync(`src/components/${name}.tsx`,'utf8'),/<PortalDrawer/);
 assert.match(source,/return createPortal\([\s\S]*className="portal-drawer-viewport lg:hidden"[\s\S]*document.body\s*\)/);
 assert.match(source,/absolute inset-0 bg-black\/60/);assert.match(source,/absolute inset-y-0 left-0/);
 assert.match(source,/useModalScrollLock\(mobileOpen\)/);assert.match(source,/mobileOpen=isOpen&&mobile/);
 assert.doesNotMatch(source,/document.body.style.overflow/);assert.match(source,/focus\(\{preventScroll:true\}\)/);
 assert.match(source,/vv\?\.addEventListener\('resize',queue\)/);assert.match(source,/vv\?\.addEventListener\('scroll',queue\)/);
 assert.match(source,/vv\?\.removeEventListener\('resize',queue\)/);assert.match(source,/vv\?\.removeEventListener\('scroll',queue\)/);
 assert.match(css,/\.portal-drawer-viewport\s*\{[^}]*height:100vh;\s*height:100dvh;[^}]*overflow:hidden/);
 assert.match(css,/\.portal-drawer-scroll\s*\{[^}]*overscroll-behavior:contain;[^}]*touch-action:pan-y/);
 assert.match(css,/\.portal-drawer-backdrop\s*\{[^}]*touch-action:none/);
 assert.match(css,/\.portal-drawer-motion\s*\{\s*transition:transform 760ms/);
});
