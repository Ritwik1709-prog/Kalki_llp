import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Link } from "react-router-dom";
import Experience from "./components/landing/Experience";
import LandingPage from "./pages/LandingPage";
import { PartnerAuthProvider } from "./context/PartnerAuthContext";

const PartnerAuthModal = lazy(() => import("./components/workspace/PartnerAuthModal"));

const DeskPage = lazy(() => import("./pages/Desk"));
const NewEngagementPage = lazy(() => import("./pages/NewEngagement"));
const EvalLabPage = lazy(() => import("./pages/EvalLab"));
const TrustBoundaryPage = lazy(() => import("./pages/TrustBoundary"));
const EngagementDetailPage = lazy(() => import("./pages/EngagementDetail"));
const EngagementDossierPage = lazy(() => import("./pages/EngagementDossier"));
const IllustrationsPage = lazy(() => import("./pages/Illustrations"));

export default function App() {
  return (
    <BrowserRouter>
      <PartnerAuthProvider>
        <Experience />
        <Suspense fallback={<main className="wrap section" role="status">Loading workspace…</main>}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/desk" element={<DeskPage />} />
            <Route path="/desk/new" element={<NewEngagementPage />} />
            <Route path="/desk/evals" element={<EvalLabPage />} />
            <Route path="/desk/boundary" element={<TrustBoundaryPage />} />
            <Route path="/engagements/:id" element={<EngagementDetailPage />} />
            <Route path="/engagements/:id/dossier" element={<EngagementDossierPage />} />
            <Route path="/illustrations" element={<IllustrationsPage />} />
            <Route
              path="*"
              element={
                <main className="wrap section">
                  <h1>Page not found.</h1>
                  <Link to="/">Return to Kalki</Link>
                </main>
              }
            />
          </Routes>
        </Suspense>
        <Suspense fallback={null}>
          <PartnerAuthModal />
        </Suspense>
      </PartnerAuthProvider>
    </BrowserRouter>
  );
}
