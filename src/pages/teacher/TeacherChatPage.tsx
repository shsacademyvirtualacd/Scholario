import React from 'react';
import TeacherShell from '../../components/teacher/TeacherShell';
import { ChatView } from '../../components/chat/ChatView';
import '../../components/chat/chat-workspace.css';

export const TeacherChatPage:React.FC=()=>(
  <TeacherShell>
    <div className="sch-chat-page max-w-7xl mx-auto">
      <header className="sch-chat-page-heading"><div><span>Communication</span><h1>Chat</h1><p>Academy messages and direct conversations.</p></div></header>
      <ChatView role="teacher" onStartNewChatTitle="Message a Student or Admin"/>
    </div>
  </TeacherShell>
);
export default TeacherChatPage;
