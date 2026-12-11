import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useSession } from '../lib/session';

/** Minimal home: the ANVAY mark, one line, one action. */
export default function Landing() {
  const { user } = useSession();
  const home = user ? (user.role === 'participant' ? '/app' : '/admin') : '/login';
  return (
    <main className="splash">
      <div className="aurora" aria-hidden><span /><span /><span /><span /></div>
      <div className="splash-center">
        <h1 className="splash-logo" aria-label="ANVAY" data-text="ANVAY">
          {'ANVAY'.split('').map((ch, i) => (
            <span key={i} style={{ animationDelay: `${120 + i * 90}ms` }} aria-hidden>{ch}</span>
          ))}
        </h1>
        <p className="splash-deva" lang="sa">अन्वय</p>
        <p className="splash-tag">Ignite the impossible.</p>
        <Link className="btn accent lg splash-cta" to={home}>
          {user ? 'Open dashboard' : 'Sign in'} <ArrowRight />
        </Link>
      </div>
      <p className="splash-foot">Technospark Club · Department of IT · PCCOER, Ravet</p>
    </main>
  );
}
