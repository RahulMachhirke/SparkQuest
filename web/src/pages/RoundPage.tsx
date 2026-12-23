import { useParams } from 'react-router';
import { useResource } from '../lib/live';
import { ApiError } from '../lib/api';
import { useSession } from '../lib/session';
import { TopBar } from '../components/TopBar';
import { ErrorState, Loading } from '../components/ui';
import CodeWorkspace from './CodeWorkspace';
import LiveQuizPage from './LiveQuizPage';
import QuizPage from './QuizPage';

export default function RoundPage() {
  const { key = '' } = useParams();
  const { user } = useSession();
  const { data, error, loading, reload } = useResource<any>(`/api/rounds/${key}`, { topics: (t) => t === 'round' || t === `team:${user?.teamId}` });
  if (loading && !data) return <><TopBar crumb="Round" /><Loading /></>;
  if (error && !data) return <><TopBar crumb="Round" /><ErrorState error={error} onRetry={reload} /></>;
  if (error instanceof ApiError && error.status === 403) return <><TopBar crumb="Round" nav={[{ to: '/app', label: 'Rounds', end: true }]} /><div className="center-note"><div><h2>Not in this round</h2><p>{error.message}</p></div></div></>;
  if (data.quizMode === 'live') return <LiveQuizPage round={data} />;
  if (data.kind === 'quiz') return <QuizPage round={data} />;
  if (['draft', 'scheduled', 'ready'].includes(data.status)) {
    return (
      <>
        <TopBar crumb={data.title} nav={[{ to: '/app', label: 'Rounds', end: true }]} />
        <div className="center-note">
          <div>
            <h2>{data.title} hasn’t started</h2>
            <p>This page opens automatically when organisers start the round.</p>
          </div>
        </div>
      </>
    );
  }
  if (data.kind === 'code' || data.kind === 'sprint') return <CodeWorkspace roundKey={key} />;
  return (
    <>
      <TopBar crumb={data.title} nav={[{ to: '/app', label: 'Rounds', end: true }]} />
      <div className="center-note"><div><h2>{data.title}</h2><p>The on-screen interface for this round is not part of this build yet.</p></div></div>
    </>
  );
}
