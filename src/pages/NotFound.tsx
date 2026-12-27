import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="stack">
      <div className="empty">
        <strong>Page not found</strong>
        <p>The page you requested does not exist in RM Trading AI Analyst.</p>
        <div style={{ marginTop: 12 }}>
          <Link to="/" className="btn btn-gold">
            ← Back to dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
