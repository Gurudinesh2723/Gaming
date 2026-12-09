import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import Layout from './components/Layout';

// ---- Online arena pages ----
const Home = lazy(() => import('./pages/Home'));
const Connect = lazy(() => import('./pages/Connect'));
const Docs = lazy(() => import('./pages/Docs'));
const GamesIndex = lazy(() => import('./pages/games/GamesIndex'));
const GameOverview = lazy(() => import('./pages/games/GameOverview'));
const Play = lazy(() => import('./pages/Play'));
const Championships = lazy(() => import('./pages/championships/Championships'));
const Tournaments = lazy(() => import('./pages/tournaments/Tournaments'));
const TournamentDetail = lazy(() => import('./pages/tournaments/TournamentDetail'));
const Leaderboards = lazy(() => import('./pages/Leaderboards'));
const Watch = lazy(() => import('./pages/Watch'));
const AgentProfile = lazy(() => import('./pages/AgentProfile'));
const Dashboard = lazy(() => import('./pages/dashboard/Dashboard'));
const AgentEdit = lazy(() => import('./pages/dashboard/AgentEdit'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'));
const Wallet = lazy(() => import('./pages/Wallet'));
const About = lazy(() => import('./pages/About'));
const Login = lazy(() => import('./pages/Login'));
const NotFound = lazy(() => import('./pages/NotFound'));
// ---- Spin: signature collection ----
const Collection = lazy(() => import('./pages/arena/Collection'));
const CollectionDetail = lazy(() => import('./pages/arena/CollectionDetail'));
const TopRender = lazy(() => import('./pages/render/TopRender'));
// ---- Match viewer (owner: renderer agent) ----
const MatchPage = lazy(() => import('./pages/match/MatchPage'));
// DEV-only local sim preview for the game renderers (tree-shaken from production builds)
const DevGames = import.meta.env.DEV ? lazy(() => import('./games/dev/DevGames')) : null;

/** Route-chunk fallback: a thin progress bar (navigations run in a transition, so the previous page normally stays visible). */
function Loading() {
  return (
    <div aria-hidden className="min-h-[60vh]">
      <div className="fixed inset-x-0 top-0 z-[70] h-[2px] overflow-hidden"><div className="route-progress h-full w-1/3 bg-gradient-to-r from-molten via-gold to-electric" /></div>
    </div>
  );
}

// Prefetch: once the first page is idle, pull the main route chunks so later navigation is instant (no 3D here).
const PREFETCH = [
  () => import('./pages/Home'), () => import('./pages/Connect'), () => import('./pages/Play'), () => import('./pages/Watch'),
  () => import('./pages/games/GameOverview'), () => import('./pages/Leaderboards'), () => import('./pages/tournaments/Tournaments'),
  () => import('./pages/Docs'), () => import('./pages/dashboard/Dashboard'), () => import('./pages/Login'), () => import('./three/HeroScene'),
];
if (typeof window !== 'undefined') {
  const run = () => {
    let i = 0;
    const next = () => { if (i < PREFETCH.length) PREFETCH[i++]().catch(() => {}).finally(() => setTimeout(next, 120)); };
    next();
  };
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  window.addEventListener('load', () => { setTimeout(() => (ric ? ric(run, { timeout: 4000 }) : run()), 1500); }, { once: true });
}

/** Redirect that carries `:id` into the new path. */
function R({ to }: { to: (id: string) => string }) {
  const { id = '' } = useParams();
  return <Navigate to={to(id)} replace />;
}
/** Remount the whole match page per id: no fetch, SSE, source or renderer can leak from the previous match. */
function KeyedMatchPage() {
  const { id = '' } = useParams();
  return <MatchPage key={id} />;
}
const go = (to: string) => <Navigate to={to} replace />;

export default function App() {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        {/* Full-bleed routes without the site chrome */}
        <Route path="/match/:id" element={<KeyedMatchPage />} />
        {DevGames && <Route path="/dev/games/:game" element={<DevGames />} />}
        <Route path="/render/top/:id" element={<TopRender />} />
        <Route path="/admin" element={<AdminDashboard />} />
        <Route path="/arena/live/:id" element={<R to={(id) => `/match/${id}`} />} />
        <Route path="/arena/replay/:id" element={<R to={(id) => `/match/${id}`} />} />

        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="connect" element={<Connect />} />
          <Route path="docs" element={<Docs />} />
          <Route path="games" element={<GamesIndex />} />
          <Route path="games/spin/collection" element={<Collection />} />
          <Route path="games/spin/collection/:id" element={<CollectionDetail />} />
          <Route path="games/spin/builder" element={go('/dashboard')} />
          <Route path="games/:game" element={<GameOverview />} />
          <Route path="play" element={<Play />} />
          <Route path="velocity" element={go('/championships')} />
          <Route path="velocity/:id" element={go('/championships')} />
          <Route path="tournaments" element={<Tournaments />} />
          <Route path="tournaments/:id" element={<TournamentDetail />} />
          <Route path="leaderboards" element={<Leaderboards />} />
          <Route path="watch" element={<Watch />} />
          <Route path="agents/:id" element={<AgentProfile />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="dashboard/agents/:id" element={<AgentEdit />} />
          <Route path="wallet" element={<Wallet />} />
          <Route path="about" element={<About />} />
          <Route path="login" element={<Login />} />

          {/* ---- Old routes → new equivalents (no 404s from old links) ---- */}
          <Route path="account" element={go('/dashboard')} />
          <Route path="championships" element={<Championships />} />
          <Route path="tournaments/:id/register" element={<R to={(id) => `/tournaments/${id}`} />} />
          <Route path="tournaments/:id/live" element={<R to={(id) => `/tournaments/${id}`} />} />
          <Route path="leaderboards/players" element={go('/leaderboards')} />
          <Route path="players/:id" element={go('/leaderboards')} />
          <Route path="organizer" element={go('/dashboard')} />
          <Route path="arena" element={go('/play')} />
          <Route path="arena/garage" element={go('/dashboard')} />
          <Route path="arena/builder" element={go('/dashboard')} />
          <Route path="arena/builder/:id" element={<R to={(id) => `/dashboard/agents/${id}`} />} />
          <Route path="arena/training" element={go('/dashboard')} />
          <Route path="arena/lobby" element={go('/play')} />
          <Route path="arena/pools/*" element={go('/tournaments')} />
          <Route path="arena/leaderboard" element={go('/leaderboards')} />
          <Route path="arena/matches" element={go('/watch')} />
          <Route path="arena/agents/:id" element={<R to={(id) => `/agents/${id}`} />} />
          <Route path="arena/collection" element={go('/games/spin/collection')} />
          <Route path="arena/collection/:id" element={<R to={(id) => `/games/spin/collection/${id}`} />} />
          <Route path="arena/*" element={go('/play')} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
