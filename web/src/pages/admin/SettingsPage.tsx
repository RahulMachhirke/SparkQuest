import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { Banner, ErrorState, Loading, useToast } from '../../components/ui';
import { Fold } from '../../components/Tips';
import { dateTime } from '../../lib/format';

/** Competition-wide settings. Every field starts from the proposal defaults and must be confirmed by an organiser. */
export default function SettingsPage() {
  const toast = useToast();
  const { data, error, loading, reload } = useResource<any>('/api/admin/config');
  const [c, setC] = useState<any>(null);
  useEffect(() => { if (data) setC(data.config); }, [data]);

  if ((loading && !data) || !c) return error ? <ErrorState error={error} onRetry={reload} /> : <Loading />;
  const dirty = JSON.stringify(c) !== JSON.stringify(data.config);
  const set = (path: string, v: unknown) => setC((x: any) => {
    const n = structuredClone(x);
    const keys = path.split('.');
    let o = n;
    for (const k of keys.slice(0, -1)) o = o[k];
    o[keys.at(-1)!] = v;
    return n;
  });
  const save = async () => {
    try {
      await api.put('/api/admin/config', c);
      toast('Settings saved. Confirm them before starting rounds.', 'ok');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const confirmCfg = async () => {
    try {
      await api.post('/api/admin/config/confirm', {});
      toast('Settings confirmed', 'ok');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const num = (path: string, label: string, hint?: string) => {
    const v = path.split('.').reduce((o, k) => o?.[k], c);
    return (
      <div className="field">
        <label htmlFor={path}>{label}</label>
        <input id={path} className="input" type="number" min={0} value={v} onChange={(e) => set(path, Number(e.target.value))} />
        {hint && <span className="hint">{hint}</span>}
      </div>
    );
  };
  const text = (path: string, label: string) => (
    <div className="field">
      <label htmlFor={path}>{label}</label>
      <input id={path} className="input" value={c[path] ?? ''} onChange={(e) => set(path, e.target.value)} />
    </div>
  );

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0, alignItems: 'center' }}>
        <div>
          <h1>Competition settings</h1>
          <p className="sub">Defaults come from the event proposal. Rounds cannot start until these are confirmed.</p>
        </div>
        <span className="spacer" />
        <div className="row">
          <button data-tip={dirty ? 'Save your changes' : 'Nothing to save yet'} className="btn" onClick={save} disabled={!dirty}>Save</button>
          <button data-tip={data.confirmedAt && !dirty ? 'Already confirmed' : dirty ? 'Save your changes first' : 'Approve these settings. Rounds cannot start until you do.'} className="btn primary" onClick={confirmCfg} disabled={dirty || !!data.confirmedAt}>Confirm settings</button>
        </div>
      </div>
      {data.confirmedAt ? <Banner kind="ok">Confirmed {dateTime(data.confirmedAt)}. Saving any change clears the confirmation.</Banner> : <Banner kind="warn">Not confirmed. Review every section, save, then confirm.</Banner>}

      <section className="panel">
        <div className="panel-head"><h2>Event</h2></div>
        <div className="panel-body config-grid">
          {text('eventName', 'Event name')}
          {text('eventDate', 'Event date')}
          {text('venue', 'Venue')}
          {text('hostCollegeName', 'Host college (for host fee)')}
        </div>
      </section>

      <Fold title="Registration" note="Capacity, team size and fees">
        <div className="panel-body config-grid">
          <label className="check"><input type="checkbox" checked={c.registrationOpen} onChange={(e) => set('registrationOpen', e.target.checked)} /> Registration open</label>
          <span />
          {num('capacity', 'Team capacity', 'Proposal: 15 teams')}
          <div className="row" style={{ gap: 12 }}>
            {num('teamSize.min', 'Min members')}
            {num('teamSize.max', 'Max members')}
          </div>
          {num('fees.host', 'Fee, host college (₹)')}
          {num('fees.external', 'Fee, other colleges (₹)')}
        </div>
      </Fold>

      <Fold title="Prizes" note="Prize money for each place">
        <div className="panel-body config-grid">
          {c.prizes.map((p: any, i: number) => (
            <div className="field" key={p.place}>
              <label htmlFor={`prize-${i}`}>{p.label} (₹)</label>
              <input id={`prize-${i}`} className="input" type="number" min={0} value={p.amount} onChange={(e) => set('prizes', c.prizes.map((x: any, j: number) => (j === i ? { ...x, amount: Number(e.target.value) } : x)))} />
            </div>
          ))}
        </div>
      </Fold>

      <Fold title="Progression and leaderboard" note="Who advances and what teams see">
        <div className="panel-body config-grid">
          <div className="field">
            <label htmlFor="qm">Progression</label>
            <select id="qm" className="select" value={c.qualification.method} onChange={(e) => set('qualification.method', e.target.value)}>
              <option value="none">None — every verified team plays</option>
              <option value="after_round3">Top N advance after Round 3</option>
            </select>
            <span className="hint">Advancement is always applied by an admin, never automatically.</span>
          </div>
          {num('qualification.advanceTopN', 'Teams advancing (top N)')}
          <div className="field">
            <label htmlFor="pv">Participant leaderboard</label>
            <select id="pv" className="select" value={c.leaderboard.participantVisibility} onChange={(e) => set('leaderboard.participantVisibility', e.target.value)}>
              <option value="published_rounds">Show the current round</option>
              <option value="hidden">Hidden</option>
            </select>
          </div>
          <label className="check"><input type="checkbox" checked={c.leaderboard.spectatorEnabled} onChange={(e) => set('leaderboard.spectatorEnabled', e.target.checked)} /> Public projector view</label>
        </div>
      </Fold>
    </div>
  );
}
