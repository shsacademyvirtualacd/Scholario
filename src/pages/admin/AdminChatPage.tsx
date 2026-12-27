import React from 'react';
import {UI_VERSION_BADGE} from '../../utils/version';
import AdminShell from '../../components/admin/AdminShell';
import { ChatView } from '../../components/chat/ChatView';
import '../../components/chat/chat-workspace.css';

export const AdminChatPage:React.FC=()=>(
  <AdminShell>
    <div className="sch-chat-page max-w-7xl mx-auto">
      <header className="sch-chat-page-heading"><div><span>Communication</span><h1>Chat <small className="sch-chat-version">{UI_VERSION_BADGE}</small></h1><p>Academy messages and direct conversations.</p></div></header>
      <ChatView role="admin" onStartNewChatTitle="Start Direct Chat (Teacher or Student)" allowNewChatWithAllStudents={true}/>
    </div>
  </AdminShell>
);
export default AdminChatPage;
