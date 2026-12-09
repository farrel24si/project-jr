import React, { useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import Modal from '../common/Modal';
import Navbar from './Navbar';
import Sidebar from './Sidebar';
import MobileNav from './MobileNav';

export default function MainLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const { logout } = useAuth();
  const navigate = useNavigate();

  const handleConfirmLogout = async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      await logout();
      setIsLogoutModalOpen(false);
      navigate('/login', { replace: true });
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#F8FAFC] flex text-slate-800 antialiased font-sans overflow-x-hidden print:block print:min-h-0 print:bg-white print:overflow-visible">
      {/* Full-Height Fixed Left Sidebar */}
      <Sidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onRequestLogout={() => {
          setSidebarOpen(false);
          setIsLogoutModalOpen(true);
        }}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 md:pl-64 print:block print:pl-0">
        <Navbar
          onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
          onRequestLogout={() => setIsLogoutModalOpen(true)}
        />

        <main className="flex-1 p-3.5 sm:p-6 lg:p-8 pb-24 md:pb-8 max-w-[1600px] w-full mx-auto space-y-5 sm:space-y-6 print:p-0 print:pb-0 print:max-w-none print:space-y-0">
          <Outlet />
        </main>
      </div>

      <MobileNav />

      <Modal
        isOpen={isLogoutModalOpen}
        onClose={() => {
          if (!isLoggingOut) setIsLogoutModalOpen(false);
        }}
        title="Konfirmasi Keluar"
        subtitle="Akhiri sesi akun SIMKOR-LAKA"
        maxWidth="max-w-md"
        closeOnBackdrop={!isLoggingOut}
      >
        <div className="space-y-5">
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Apakah Anda yakin ingin keluar dari akun saat ini? Anda perlu masuk kembali untuk mengakses sistem.
          </p>
          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={isLoggingOut}
              onClick={() => setIsLogoutModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 transition-colors cursor-pointer"
            >
              Batalkan
            </button>
            <button
              type="button"
              disabled={isLoggingOut}
              onClick={handleConfirmLogout}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 shadow-xs transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{isLoggingOut ? 'Keluar...' : 'Lanjutkan Keluar'}</span>
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
