import React from 'react';
import {UI_VERSION_BADGE} from '../../utils/version';
import StudentShell from '../../components/student/StudentShell';
import { ChatView } from '../../components/chat/ChatView';
import '../../components/chat/chat-workspace.css';

export const StudentChatPage:React.FC=()=>(
  <StudentShell>
    <div className="sch-chat-page max-w-7xl mx-auto">
      <header className="sch-chat-page-heading"><div><span>Communication</span><h1>Chat <small className="sch-chat-version">{UI_VERSION_BADGE}</small></h1><p>Academy messages and direct conversations.</p></div></header>
      <ChatView role="student" onStartNewChatTitle="Message a Teacher or Admin Support"/>
    </div>
  </StudentShell>
);
export default StudentChatPage;
