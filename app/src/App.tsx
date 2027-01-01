import { Suspense, lazy, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./lib/auth";
import DashboardPage from "./pages/DashboardPage";
import SignIn from "./pages/SignIn";

const ToolsPage = lazy(() => import("./pages/ToolsPage"));
const PeoplePage = lazy(() => import("./pages/PeoplePage"));
const HistoryPage = lazy(() => import("./pages/HistoryPage"));
const CheckPage = lazy(() => import("./pages/CheckPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const HelpPage = lazy(() => import("./pages/HelpPage"));

const LOADING = <div className="center muted">Loading…</div>;
const NAV = [
  { to: "/dashboard", label: "Dashboard" },
  { to: "/tools", label: "Tools" },
  { to: "/people", label: "Students & Staff" },
  { to: "/history", label: "History" },
  { to: "/check", label: "Nightly Check" },
  { to: "/settings", label: "Settings" },
  { to: "/help", label: "How It Works" },
];

export default function App() {
  const { loading, session, role, error, signOut } = useAuth();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  if (loading) return LOADING;
  if (!session) return <SignIn />;
  if (!role) {
    return (
      <div className="center">
        <div className="card narrow stack">
          <h1>{error ? "Couldn't check your access" : "No access"}</h1>
          <p className="muted">{error ?? "Lab Toolbox is for the Healthy Home Academy only, and this login isn't on its list. Ask one of its admins to add you."}</p>
          <button className="btn" onClick={signOut}>Sign out</button>
        </div>
      </div>
    );
  }
  return (
    <div className="shell">
      <header className={`topbar${menuOpen ? " open" : ""}`}>
        <div className="brand"><b>Lab Toolbox</b><small>Healthy Home Academy</small></div>
        <div className="here">{NAV.find((n) => pathname.startsWith(n.to))?.label}</div>
        <button type="button" className="menubtn" aria-expanded={menuOpen} aria-controls="mainnav" onClick={() => setMenuOpen(!menuOpen)}>
          {menuOpen ? "✕ Close" : "☰ Menu"}
        </button>
        <nav className="nav" id="mainnav" onClick={() => setMenuOpen(false)}>{NAV.map((n) => <NavLink key={n.to} to={n.to}>{n.label}</NavLink>)}</nav>
        <div className="who"><span className="subtle">{session.user.email}</span><button className="btn link" onClick={signOut}>Sign out</button></div>
      </header>
      <main className="page">
        <Suspense fallback={LOADING}>
          <Routes>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/tools" element={<ToolsPage />} />
            <Route path="/people" element={<PeoplePage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/check" element={<CheckPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}
