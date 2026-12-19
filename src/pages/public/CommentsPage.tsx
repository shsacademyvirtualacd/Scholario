import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import Navbar from '../../components/layout/Navbar';
import Footer from '../../components/layout/Footer';
import ShsCommentsSection from '../../components/home/ShsCommentsSection';
import StudentShell from '../../components/student/StudentShell';
import TeacherShell from '../../components/teacher/TeacherShell';
import AdminShell from '../../components/admin/AdminShell';
import { useAuth } from '../../features/auth/AuthContext';

const CommentsPage: React.FC = () => {
  const { session, profile } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  if (session && profile?.role === 'student') {
    return (
      <StudentShell>
        <ShsCommentsSection standalone />
      </StudentShell>
    );
  }

  if (session && profile?.role === 'teacher') {
    return (
      <TeacherShell>
        <ShsCommentsSection standalone />
      </TeacherShell>
    );
  }

  if (session && profile?.role === 'admin') {
    return (
      <AdminShell>
        <ShsCommentsSection standalone />
      </AdminShell>
    );
  }

  const handleNavigate = (page: string) => {
    if (page === 'student') navigate('/student');
    else if (page === 'admin') navigate('/admin');
    else if (page === 'login') navigate('/login');
    else if (page === 'register') navigate('/register');
    else navigate('/');
  };

  return (
    <div className="min-h-screen bg-[#F7F5FF] flex flex-col">
      <Navbar onNavigate={handleNavigate} />
      <main className="flex-1 pt-24 sm:pt-28 pb-12 px-4 sm:px-6 lg:px-8">
        <ShsCommentsSection standalone />
      </main>
      <Footer onNavigate={handleNavigate} />
    </div>
  );
};

export default CommentsPage;
