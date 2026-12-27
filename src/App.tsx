import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import LiveChart from './pages/LiveChart';
import Strategies from './pages/Strategies';
import StrategyDetail from './pages/StrategyDetail';
import Combine5 from './pages/Combine5';
import Overall from './pages/Overall';
import TopDown from './pages/TopDown';
import AnalyseAll from './pages/AnalyseAll';
import Compare from './pages/Compare';
import Calculator from './pages/Calculator';
import Calendar from './pages/Calendar';
import Backtest from './pages/Backtest';
import Journal from './pages/Journal';
import Alerts from './pages/Alerts';
import Settings from './pages/Settings';
import LearningCenter from './pages/LearningCenter';
import LearningSignalDetailPage from './pages/LearningSignalDetail';
import NotFound from './pages/NotFound';

export default function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/chart" element={<LiveChart />} />
        <Route path="/forex" element={<Navigate to="/" replace />} />
        <Route path="/crypto" element={<Navigate to="/" replace />} />
        <Route path="/live-chart" element={<Navigate to="/chart" replace />} />
        <Route path="/strategies" element={<Strategies />} />
        <Route path="/strategies/:id" element={<StrategyDetail />} />
        <Route path="/combine" element={<Combine5 />} />
        <Route path="/overall" element={<Overall />} />
        <Route path="/strategies/combine" element={<Combine5 />} />
        <Route path="/top-down" element={<TopDown />} />
        <Route path="/analyse-all" element={<AnalyseAll />} />
        <Route path="/compare" element={<Compare />} />
        <Route path="/calculator" element={<Calculator />} />
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/backtest" element={<Backtest />} />
        <Route path="/journal" element={<Journal />} />
        <Route path="/alerts" element={<Alerts />} />
        <Route path="/learning" element={<LearningCenter />} />
        <Route path="/learning/signals/:id" element={<LearningSignalDetailPage />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Layout>
  );
}
