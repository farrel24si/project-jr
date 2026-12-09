import React from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { LayoutDashboard, Users, CalendarCheck, History, BarChart3, UserCheck, User } from 'lucide-react';

export default function MobileNav() {
  const { isKabag, isPelayanan, currentUser } = useAuth();

  const petugasTabs = [
    { to: '/petugas', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/petugas/korban', label: 'Korban', icon: Users },
    { to: '/petugas/pemantauan', label: 'Pemantauan', icon: CalendarCheck },
    { to: '/petugas/riwayat', label: 'Riwayat', icon: History },
    { to: '/petugas/profil', label: 'Profil', icon: User }
  ];

  const kabagTabs = [
    { to: '/kabag', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/kabag/korban', label: 'Korban', icon: Users },
    { to: '/kabag/kinerja', label: 'Kinerja', icon: BarChart3 },
    { to: '/kabag/petugas', label: 'Petugas', icon: UserCheck },
    { to: '/kabag/profil', label: 'Profil', icon: User }
  ];

  const pelayananTabs = [
    { to: '/pelayanan', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/pelayanan/korban', label: 'Korban', icon: Users },
    { to: '/pelayanan/petugas', label: 'Petugas', icon: UserCheck },
    { to: '/pelayanan/profil', label: 'Profil', icon: User }
  ];

  const isPelayananRole = isPelayanan || currentUser?.role === 'admin_pelayanan';
  const tabs = isPelayananRole
    ? pelayananTabs
    : (isKabag || currentUser?.role === 'super_admin')
      ? kabagTabs
      : petugasTabs;

  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-slate-200 shadow-lg print:hidden">
      <div className={`grid ${tabs.length === 5 ? 'grid-cols-5' : (tabs.length === 4 ? 'grid-cols-4' : 'grid-cols-3')} max-w-md mx-auto`}>
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center py-2 text-[10px] font-semibold transition-colors ${
                  isActive
                    ? 'text-[#145DA0] font-bold bg-blue-50/70 border-t-2 border-[#145DA0]'
                    : 'text-slate-500 hover:text-slate-900'
                }`
              }
            >
              <Icon className="w-4 h-4 mb-0.5" />
              <span>{tab.label}</span>
            </NavLink>
          );
        })}
      </div>
    </div>
  );
}
