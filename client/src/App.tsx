import { useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import Dashboard from './pages/Dashboard';
import Editor from './pages/Editor';
import Exports from './pages/Exports';
import Import from './pages/Import';
import Kick from './pages/Kick';
import Landing from './pages/Landing';
import NotFound from './pages/NotFound';
import Settings from './pages/Settings';
import YouTube from './pages/YouTube';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [pathname]);
  return null;
}

function ShellLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

export default function App() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route element={<ShellLayout />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/youtube" element={<YouTube />} />
          <Route path="/kick" element={<Kick />} />
          <Route path="/import" element={<Import />} />
          <Route path="/editor" element={<Navigate to="/dashboard" replace />} />
          <Route path="/editor/:sourceId" element={<Editor />} />
          <Route path="/exports" element={<Exports />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </>
  );
}
