import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';

const require=createRequire(import.meta.url);
const src=fs.readFileSync('src/components/common/PortalMotion.tsx','utf8');
const css=fs.readFileSync('src/components/common/portal-motion.css','utf8');
const code=transformSync(src,{loader:'tsx',format:'cjs',jsx:'transform'}).code;
function moduleWithHooks(hooks){
 const module={exports:{}};
 const req=p=>p==='react'? {...React,...hooks}:p.endsWith('.css')?{}:require(p);
 new Function('require','module','exports',code)(req,module,module.exports);
 return module.exports;
}
function harness(reduced=false){
 let state,hasState=false,previous,cleanup,nextEffect,renders=0,changed=false,now=0,seq=0;const pending=new Map();
 const window={matchMedia:()=>({matches:reduced}),setTimeout:(fn,delay)=>{const id=++seq;pending.set(id,{at:now+delay,fn});return id;},clearTimeout:id=>pending.delete(id)};
 const old=globalThis.window;globalThis.window=window;
 const module=moduleWithHooks({
  useState(initial){if(!hasState){state=initial;hasState=true}return [state,value=>{if(value!==state){state=value;changed=true;}}]},
  useEffect(fn,deps){if(!previous||deps.some((d,i)=>d!==previous[i])) nextEffect={fn,deps};}
 });
 function render(open){let result;do{changed=false;nextEffect=null;result=module.useAnimatedPresence(open);if(nextEffect){cleanup?.();previous=nextEffect.deps;cleanup=nextEffect.fn();}if(++renders>100)throw Error('infinite render');}while(changed);return result}
 function advance(ms){const end=now+ms;for(const [id,t]of [...pending])if(t.at<=end){now=t.at;pending.delete(id);t.fn()}now=end}
 return {render,advance,restore(){cleanup?.();if(old===undefined)delete globalThis.window;else globalThis.window=old}};
}
test('opening has immediate state; closing retains exactly the visual exit interval',()=>{
 const h=harness();try{
 assert.equal(h.render(false),false);assert.equal(h.render(true),true);
 assert.equal(h.render(false),true);
 h.advance(379);assert.equal(h.render(false),true);
 h.advance(1);assert.equal(h.render(false),false);
 }finally{h.restore();}
});
test('rapid reopen cancels pending removal; subsequent close still finishes',()=>{
 const h=harness();try{
 h.render(true);h.render(false);h.advance(100);assert.equal(h.render(true),true);
 h.advance(1000);assert.equal(h.render(true),true);
 h.render(false);h.advance(380);assert.equal(h.render(false),false);
 }finally{h.restore();}
});
test('reduced motion skips close retention',()=>{
 const h=harness(true);try{h.render(true);assert.equal(h.render(false),false)}finally{h.restore()}
});
const rendered=(open,retained,kind)=>{
 const m=moduleWithHooks({useState:()=>[retained,()=>{}],useEffect:()=>{}});
 const Component=kind==='disclosure'?m.AnimatedDisclosure:kind==='row'?m.AnimatedTableRow:m.AnimatedSurface;
 const children=()=>kind==='row'?React.createElement('tr',null,React.createElement('td',{colSpan:2},'detail')):React.createElement('div',null,'detail');
 const node=React.createElement(Component,{open,children});
 return renderToStaticMarkup(kind==='row'?React.createElement('table',null,React.createElement('tbody',null,node)):node);
};
test('closed surfaces are inert and aria-hidden, unlike open surfaces',()=>{
 for(const type of ['disclosure','popover','row']){
  const a=rendered(true,true,type),b=rendered(false,true,type),c=rendered(false,false,type);
  assert.match(a,/data-motion-state="entering"/);
  assert.match(b,/data-motion-state="leaving"/);
  assert.match(b,/inert=""/);assert.match(b,/aria-hidden="true"/);
  assert.doesNotMatch(a,/inert=""/);assert.doesNotMatch(c,/detail/);
 }
});
test('inline animated table rows retain valid tbody/tr/td hierarchy',()=>{
 assert.match(rendered(true,true,'row'),/<tbody><tr[^>]*><td colSpan="2"/i);
 assert.doesNotMatch(rendered(true,true,'row'),/<tbody><div/);
});
test('keyframes cover actual height and bidirectional sheets, popovers and drawers',()=>{
 assert.match(css,/--portal-motion-enter: 480ms/);
 assert.match(css,/--portal-motion-exit: 380ms/);
 for(const name of ['portal-disclose-in','portal-disclose-out','portal-sheet-in','portal-sheet-out','portal-pop-in','portal-pop-out','portal-dialog-in','portal-dialog-out','portal-drawer-in','portal-drawer-out']){
  assert.ok(css.includes('@keyframes '+name),name);
 }
 assert.match(css,/grid-template-rows:0fr/);assert.match(css,/grid-template-rows:1fr/);
 assert.match(css,/prefers-reduced-motion:reduce/);assert.match(css,/pointer-events:none !important/);
 assert.ok(css.includes('details::details-content'));
});
test('shared surfaces and the original timer wire the reusable motion primitives',()=>{
 const files=['PortalModal','ConfirmModal','GlobalSearchModal','ProfileDropdownMenu'].map(n=>'src/components/common/'+n+'.tsx').concat('src/components/student/shared/StudentBottomSheet.tsx','src/components/admin/AdminDrawer.tsx');
 for(const file of files){let s=fs.readFileSync(file,'utf8');assert.match(s,/useAnimatedPresence/);assert.match(s,/inert=\{!/);assert.match(s,/data-motion-state/)}
 const timer=fs.readFileSync('src/pages/student/StudentDashboardPage.tsx','utf8');
 assert.match(timer,/<AnimatedDisclosure open=\{isExpanded\}/);assert.match(timer,/>\s*Active\s*<\/span>/);
 assert.doesNotMatch(timer,/\{timeFormatted\} Active/);
});
