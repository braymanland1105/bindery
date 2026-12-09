import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Shell from './Shell';
import HomePage from '../features/home/HomePage';

const MergePage = lazy(() => import('../features/merge/MergePage'));
const WordPage = lazy(() => import('../features/word/WordMergePage'));
const OptimizePage = lazy(() => import('../features/optimize/OptimizePage'));
const ImposePage = lazy(() => import('../features/impose/ImposePage'));
const PosterPage = lazy(() => import('../features/poster/PosterPage'));

function PageFallback() {
  return (
    <div className="page" aria-busy="true" aria-label="Loading tool">
      <div className="page-loading">
        <span className="page-loading__orb"><span className="icon">auto_awesome</span></span>
        <strong>Opening the workshop…</strong>
        <div className="page-loading__lines">
          <span className="skeleton" style={{ width: '42%', height: 42, borderRadius: 18 }} />
          <span className="skeleton" style={{ width: '72%', height: 18, borderRadius: 99 }} />
          <span className="skeleton" style={{ width: '58%', height: 14, borderRadius: 99 }} />
        </div>
        <div className="page-loading__card skeleton" />
      </div>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<HomePage />} />
        <Route path="merge" element={<Suspense fallback={<PageFallback />}><MergePage /></Suspense>} />
        <Route path="word" element={<Suspense fallback={<PageFallback />}><WordPage /></Suspense>} />
        <Route path="optimize" element={<Suspense fallback={<PageFallback />}><OptimizePage /></Suspense>} />
        <Route path="booklet" element={<Suspense fallback={<PageFallback />}><ImposePage /></Suspense>} />
        <Route path="poster" element={<Suspense fallback={<PageFallback />}><PosterPage /></Suspense>} />
        <Route path="cut-stack" element={<Navigate to="/booklet" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
