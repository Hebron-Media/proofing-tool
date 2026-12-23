import { useEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, type User } from './api';
import { AuthContext, useAuth } from './components/common';
import { LoginPage } from './pages/Login';
import { DashboardPage } from './pages/Dashboard';
import { ProjectsPage } from './pages/Projects';
import { ProjectPage } from './pages/Project';
import { ProofViewer } from './pages/ProofViewer';
import { AdminPage } from './pages/Admin';
import { GuestEntryPage } from './pages/GuestEntry';

function Shell({ children }: { children: ReactNode }) {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const logout = async () => {
    await api.post('/auth/logout');
    setUser(null);
    navigate('/login');
  };
  return (
    <>
      <nav className="topnav">
        <span className="brand">
          <img src="/favicon.svg" width={24} height={24} alt="" /> Proofing
        </span>
        <NavLink to="/" end className={({ isActive }) => `nav${isActive ? ' on' : ''}`}>
          Dashboard
        </NavLink>
        {user?.role !== 'guest' && (
          <NavLink to="/projects" className={({ isActive }) => `nav${isActive ? ' on' : ''}`}>
            Projects
          </NavLink>
        )}
        {user?.role === 'admin' && (
          <NavLink to="/admin" className={({ isActive }) => `nav${isActive ? ' on' : ''}`}>
            Users
          </NavLink>
        )}
        <span className="spacer" />
        <span className="who">
          {user?.name}
          {user?.role === 'guest' ? ' (external reviewer)' : ''}
        </span>
        <button className="small" onClick={logout}>
          Sign out
        </button>
      </nav>
      {children}
    </>
  );
}

function RequireAuth({ children, staff, admin, bare }: { children: ReactNode; staff?: boolean; admin?: boolean; bare?: boolean }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (staff && user.role === 'guest') return <Navigate to="/" replace />;
  if (admin && user.role !== 'admin') return <Navigate to="/" replace />;
  return bare ? <>{children}</> : <Shell>{children}</Shell>;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get<{ user: User | null }>('/auth/me')
      .then((d) => setUser(d.user))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="center-msg" style={{ marginTop: '30vh' }}><div className="spinner" /></div>;

  return (
    <AuthContext.Provider value={{ user, setUser }}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/r/:token" element={<GuestEntryPage />} />
          <Route path="/" element={<RequireAuth><DashboardPage /></RequireAuth>} />
          <Route path="/projects" element={<RequireAuth staff><ProjectsPage /></RequireAuth>} />
          <Route path="/projects/:id" element={<RequireAuth staff><ProjectPage /></RequireAuth>} />
          <Route path="/proofs/:id" element={<RequireAuth bare><ProofViewer /></RequireAuth>} />
          <Route path="/admin" element={<RequireAuth admin><AdminPage /></RequireAuth>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthContext.Provider>
  );
}
