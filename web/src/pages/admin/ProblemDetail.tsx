import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { Banner, ErrorState, Loading, useToast } from '../../components/ui';
import { LANG_LABEL, verdictText } from '../../lib/format';

export default function ProblemDetail() {
  const { id = '' } = useParams();
  const toast = useToast();
  const { data: p, error, loading, reload } = useResource<any>(`/api/admin/problems/${id}`);
  const [lang, setLang] = useState('python');
  const [tab, setTab] = useState<'reference' | 'starter'>('starter');
  const [validation, setValidation] = useState<any>(null);
  const [validating, setValidating] = useState(false);

  if (loading && !p) return <Loading />;
  if (error && !p) return <ErrorState error={error} onRetry={reload} />;
  const c = p.current;
  const langs = Object.keys(c?.referenceSolution ?? {});

  const validate = async () => {
    setValidating(true);
    setValidation(null);
    try {
      setValidation(await api.post(`/api/admin/problems/${id}/validate`, { language: lang }));
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setValidating(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <p className="eyebrow"><Link to="/admin/rounds">Rounds</Link> / <span className="mono">{p.slug}</span></p>
          <h1>{p.title}</h1>
          <p className="sub">Version {c?.version} · {Number(c?.maxScore)} points · {c?.timeLimitMs} ms · {Math.round((c?.memoryLimitKb ?? 0) / 1024)} MB · compare: {c?.compareMode}{!p.active && ' · inactive'}</p>
        </div>
      </div>

      <div className="split-2">
        <section className="panel">
          <div className="panel-head"><h2>Statement</h2></div>
          <div className="panel-body prose">
            <p style={{ whiteSpace: 'pre-wrap' }}>{c.statement}</p>
            {c.inputSpec && <><h3>Input</h3><p style={{ whiteSpace: 'pre-wrap' }}>{c.inputSpec}</p></>}
            {c.outputSpec && <><h3>Output</h3><p style={{ whiteSpace: 'pre-wrap' }}>{c.outputSpec}</p></>}
            {c.constraints && <><h3>Constraints</h3><p style={{ whiteSpace: 'pre-wrap' }}>{c.constraints}</p></>}
            {c.bugNotes && <><h3>Planted bugs (organisers only)</h3><p style={{ whiteSpace: 'pre-wrap' }}>{c.bugNotes}</p></>}
          </div>
        </section>
        <section className="panel">
          <div className="panel-head">
            <div className="seg" role="tablist">
              <button data-tip="The broken code teams start with" role="tab" aria-selected={tab === 'starter'} onClick={() => setTab('starter')}>Buggy starter</button>
              <button data-tip="The correct solution. Teams never see it." role="tab" aria-selected={tab === 'reference'} onClick={() => setTab('reference')}>Reference</button>
            </div>
            <span className="spacer" />
            <select className="select sm" style={{ width: 120 }} value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language">
              {langs.map((l) => <option key={l} value={l}>{LANG_LABEL[l] ?? l}</option>)}
            </select>
          </div>
          <pre className="block plain" style={{ margin: 0, maxHeight: 420, borderRadius: 0, border: 0 }}>{(tab === 'starter' ? c.starterCode : c.referenceSolution)?.[lang] ?? '—'}</pre>
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>Reference validation</h2>
          <span className="xs muted">Runs the reference solution through the configured judge against every test.</span>
          <span className="spacer" />
          <button data-tip="Run the correct solution against every test to check the problem works" className="btn primary" onClick={validate} disabled={validating}>{validating ? 'Validating…' : `Validate ${LANG_LABEL[lang] ?? lang}`}</button>
        </div>
        {validation && (
          <div className="panel-body stack">
            {validation.judgeMode === 'mock' && <Banner kind="warn">Judge is in mock mode. This checks the pipeline, not real compilation. Validate again with Judge0 before the event.</Banner>}
            <Banner kind={validation.allPassed ? 'ok' : 'err'}>{validation.allPassed ? 'Reference passes every test' : 'Reference fails at least one test — fix the problem before the round'} · {validation.elapsedMs} ms</Banner>
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              {validation.tests.map((t: any) => (
                <span key={t.seq} className={`chip verdict v-${t.verdict}`} title={t.stderr ?? t.compileOutput ?? ''}>#{t.seq + 1} {t.kind} · {verdictText('completed', t.verdict)}{t.timeMs != null ? ` · ${t.timeMs} ms` : ''}</span>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Test cases</h2><span className="xs muted">{c.tests.length} tests · hidden data never reaches participants</span></div>
        <div className="table-wrap" style={{ maxHeight: 480 }}>
          <table className="table">
            <thead><tr><th>#</th><th>Kind</th><th className="num">Weight</th><th>Input</th><th>Expected output</th></tr></thead>
            <tbody>
              {c.tests.map((t: any) => (
                <tr key={t.id}>
                  <td className="mono">{t.seq + 1}</td>
                  <td>{t.kind}</td>
                  <td className="num mono">{Number(t.weight)}</td>
                  <td><pre className="cell-pre">{t.input}</pre></td>
                  <td><pre className="cell-pre">{t.expectedOutput}</pre></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
