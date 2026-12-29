import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const source=readFileSync('src/pages/student/StudentDashboardPage.tsx','utf8');
const begin=source.indexOf('const FocusTimerCard:');
const end=source.indexOf('\n};',begin)+3;
assert.ok(begin>=0 && end>begin);
const code=transformSync(source.slice(begin,end)+'\nmodule.exports=FocusTimerCard;', {loader:'tsx',jsx:'transform',format:'cjs'}).code;
const require=createRequire(import.meta.url);

for(const expanded of [true,false]){
  for(const running of [true,false]){
    for(const mode of ['focus','break']){
      test(`single timer: ${expanded?'expanded':'collapsed'}, ${running?'running':'paused'}, ${mode}`,()=>{
        const states=[expanded,{mode,remainingMs:296000,deadline:running?Date.now()+296000:null,sessions:2}];
        const module={exports:null};
        const names=['React','useState','useEffect','useRef','Timer','ChevronUp','ChevronDown','Play','Pause','AnimatedDisclosure','useAnimatedPresence','initialFocusTimer','advanceFocusTimer','resetFocusTimer','selectFocusMode','toggleFocusTimer','module'];
        const icons=require('lucide-react');
        new Function(...names,code)(React,()=>[states.shift(),()=>{}],()=>{},()=>({current:null}),icons.Timer,icons.ChevronUp,icons.ChevronDown,icons.Play,icons.Pause,({open,children})=>open?(typeof children==='function'?children():children):null,open=>open,()=>({}),()=>{},()=>{},()=>{},()=>{},module);
        const html=renderToStaticMarkup(React.createElement(module.exports));
        assert.equal((html.match(/04:56/g)||[]).length,1);
        assert.match(html,new RegExp('aria-expanded="'+expanded+'"'));
        assert.equal(html.includes('>Active</span>'),running);
        assert.equal(html.includes('Focus (25m)'),expanded);
        if(expanded)assert.ok(html.includes(running?'>Pause</span>':'>Start</span>'));
      });
    }
  }
}
