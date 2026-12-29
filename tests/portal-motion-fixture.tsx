import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatedDisclosure, AnimatedSurface, AnimatedTableRow, AnimatedMount } from '../src/components/common/PortalMotion';
import PortalModal from '../src/components/common/PortalModal';
import { ConfirmModal } from '../src/components/common/ConfirmModal';
import StudentBottomSheet from '../src/components/student/shared/StudentBottomSheet';
import AdminDrawer from '../src/components/admin/AdminDrawer';

function Fixture(){
  const [expanded,setExpanded]=useState(false);
  const [menu,setMenu]=useState(false);
  const [row,setRow]=useState(false);
  const [modal,setModal]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const [sheet,setSheet]=useState(false);
  const [drawer,setDrawer]=useState(false);
  const [mounted,setMounted]=useState(false);
  return <div className="portal-workspace"><main>
    <button id="toggle" onClick={()=>setExpanded(x=>!x)} aria-expanded={expanded}>Toggle disclosure</button>
    <section id="disclosure"><AnimatedDisclosure open={expanded}>{()=> <div style={{height:180,background:'teal'}}><button id="inside">Inside control</button></div>}</AnimatedDisclosure></section>
    <button id="menu-toggle" onClick={()=>setMenu(x=>!x)}>Toggle menu</button>
    <AnimatedSurface open={menu}>{()=> <div id="popover" style={{height:100,background:'cyan'}}><button>Menu item</button></div>}</AnimatedSurface>
    <button id="row-toggle" onClick={()=>setRow(x=>!x)}>Toggle table row</button>
    <table><tbody><tr><td>Normal row</td></tr><AnimatedTableRow open={row}>{()=> <tr id="detail-row"><td style={{padding:0}}><div style={{height:100}}>Row detail</div></td></tr>}</AnimatedTableRow></tbody></table>
    <button id="modal-toggle" onClick={()=>setModal(true)}>Open dialog</button><button id="confirm-toggle" onClick={()=>setConfirm(true)}>Open confirm</button>
    <button id="sheet-toggle" onClick={()=>setSheet(true)}>Open bottom sheet</button><button id="drawer-toggle" onClick={()=>setDrawer(true)}>Open drawer</button>
    <button id="mount-toggle" onClick={()=>setMounted(true)}>Open mounted dialog</button>
    <PortalModal open={modal} onClose={()=>setModal(false)} title="Dialog fixture">Dialog content</PortalModal>
    <ConfirmModal open={confirm} onClose={()=>setConfirm(false)} onConfirm={()=>{}} title="Confirm fixture" description="Confirmation"/>
    <StudentBottomSheet isOpen={sheet} onClose={()=>setSheet(false)} title="Sheet fixture">Sheet content</StudentBottomSheet>
    <AdminDrawer open={drawer} onClose={()=>setDrawer(false)} title="Drawer fixture">Drawer content</AdminDrawer>
    <AnimatedMount open={mounted}>{()=> <PortalModal open={mounted} onClose={()=>setMounted(false)} title="Mounted fixture">Created only while present</PortalModal>}</AnimatedMount>
  </main></div>
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
