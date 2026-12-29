import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const require=createRequire(import.meta.url);
const source=readFileSync('src/components/common/PortalDrawer.tsx','utf8');
const code=transformSync(source,{loader:'tsx',format:'cjs',jsx:'transform'}).code;
function renderFor({open,mobile,viewport}){
 const win=globalThis.window,doc=globalThis.document;
 const body={marker:'document.body'};globalThis.document={body};globalThis.window={matchMedia:()=>({matches:!mobile})};
 const module={exports:{}};let state=0,portalDestination=null,locked=null;
 const req=name=>{
  if(name==='react')return {...React,useState:init=>{const i=state++;return [i===0?viewport:i===1?mobile:typeof init==='function'?init():init,()=>{}];},useEffect:()=>{},useLayoutEffect:()=>{},useRef:()=>({current:null})};
  if(name==='react-dom')return {createPortal:(element,destination)=>{portalDestination=destination;return element;}};
  if(name==='react-router-dom')return {useNavigate:()=>()=>{},useLocation:()=>({pathname:'/admin/roster'})};
  if(name==='./PortalMotion')return {AnimatedDisclosure:({open,children})=>open?children():null};
  if(name==='../../hooks/useModalScrollLock')return {useModalScrollLock:open=>{locked=open;}};
  if(name==='../../lib/drawerViewport')return {drawerViewportBounds:()=>viewport,drawerSwipeIntent:()=> 'pending'};
  if(name==='../ui/Logo')return {__esModule:true,default:()=>React.createElement('b',null,'Scholario')};
  return require(name);
 };
 try{
  new Function('require','module','exports',code)(req,module,module.exports);
  const html=renderToStaticMarkup(React.createElement(module.exports.PortalDrawer,{isOpen:open,onClose:()=>{},role:'admin',profile:null,navGroups:[{title:'Finance & Tools',items:[{icon:()=>React.createElement('i'),label:'Sage',path:'/admin/sage'},{icon:()=>React.createElement('i'),label:'Assessment Centre',path:'/admin/tests'}]}],onOpenSearch:()=>{}}));
  return {html,portalDestination,locked,body};
 } finally {if(win===undefined)delete globalThis.window;else globalThis.window=win;if(doc===undefined)delete globalThis.document;else globalThis.document=doc;}
}
test('drawer markup and backdrop share one full-height body portal after toolbar collapse',()=>{
 for(const h of [710,762,810]){
  const {html,portalDestination,body,locked}=renderFor({open:true,mobile:true,viewport:{top:0,left:0,width:390,height:h}});
  assert.equal(portalDestination,body);assert.equal(locked,true);
  assert.match(html,new RegExp('class="portal-drawer-viewport lg:hidden" style="top:0;left:0;width:390px;height:'+h+'px"'));
  assert.match(html,/class="absolute inset-0[^\"]*portal-drawer-backdrop is-open/);assert.match(html,/class="absolute inset-y-0 left-0[^\"]*portal-drawer-motion translate-x-0 pointer-events-auto/);
  assert.match(html,/portal-drawer-scroll/);assert.match(html,/Assessment Centre/);assert.match(html,/Close/);
  assert.doesNotMatch(html,/aria-hidden="true" inert="" role="dialog"/);
 }
});
test('closed or desktop drawer never traps page scrolling or interaction',()=>{
 for(const [open,mobile] of [[false,true],[true,false]]){
  const {html,locked}=renderFor({open,mobile,viewport:null});assert.equal(locked,false);
  assert.match(html,/aria-hidden="true" inert=""/);assert.match(html,/portal-drawer-backdrop is-closed/);assert.match(html,/-translate-x-full pointer-events-none/);
 }
});
