import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Save, Send } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { Banner, ErrorState, Loading, useConfirm, useToast } from '../../components/ui';

/**
 * Pen-and-paper rounds (Round 4): faculty mark the papers, an organiser types one total per team.
 * Enter moves to the next team, so a whole stack of papers can be typed in quickly.
 */
export function PaperMarks({ r, onChanged }: { r: any; onChanged: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const sheet = useResource<any>(`/api/admin/rounds/${r.key}/marks`, { topics: (t) => t === 'staff' || t === 'round' });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  const data = sheet.data;
  const published = r.status === 'published';
  const max: number = data?.maxMarks ?? 20;

  // Drop local edits that now match the saved value (after a save or a live update).
  useEffect(() => {
    if (!data) return;
    setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id, v]) => {
      const t = data.teams.find((x: any) => x.id === id);
      return t && String(t.marks ?? '') !== v;
    })));
  }, [data]);

  const teams: any[] = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const all = data?.teams ?? [];
    return q ? all.filter((t: any) => `${t.code} ${t.name} ${t.college ?? ''}`.toLowerCase().includes(q)) : all;
  }, [data, filter]);

  if (sheet.loading && !data) return <Loading />;
  if (sheet.error && !data) return <ErrorState error={sheet.error} onRetry={sheet.reload} />;

  const valueOf = (t: any) => (t.id in draft ? draft[t.id] : t.marks === null ? '' : String(t.marks));
  const invalid = (v: string) => v !== '' && (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > max);
  const changed = Object.entries(draft).filter(([, v]) => v !== '');
  const bad = changed.some(([, v]) => invalid(v));
  const entered = data.teams.filter((t: any) => t.marks !== null).length;

  const save = async () => {
    if (bad) return toast(`Marks must be between 0 and ${max}`, 'err');
    setBusy(true);
    try {
      const res = await api.put<{ saved: number }>(`/api/admin/rounds/${r.key}/marks`, { marks: changed.map(([teamId, v]) => ({ teamId, marks: Number(v) })) });
      toast(`Saved marks for ${res.saved} team${res.saved === 1 ? '' : 's'}`, 'ok');
      await sheet.reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    const missing = data.teams.length - entered;
    const c = await confirm({
      title: `Publish ${r.title} marks?`,
      body: `${entered} of ${data.teams.length} teams have marks${missing ? `; ${missing} without marks will show no score for this round` : ''}. Participants will see these scores on the leaderboard. You can unpublish to correct a mark.`,
      confirm: 'Publish marks',
    });
    if (!c.ok) return;
    setBusy(true);
    try {
      await api.post(`/api/admin/rounds/${r.key}/marks/publish`, { version: r.version });
      toast('Marks published', 'ok');
      onChanged();
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => {
    const rows = [['team_code', 'team_name', 'college', `marks_out_of_${max}`], ...data.teams.map((t: any) => [t.code, t.name, t.college ?? '', t.marks ?? ''])];
    const csv = rows.map((row) => row.map((v: unknown) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `${r.key}-marks.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Enter marks</h2>
        <span className="xs muted">{entered} of {data.teams.length} teams marked · out of {max}</span>
      </div>
      <div className="panel-body stack" style={{ gap: 12 }}>
        {published ? (
          <Banner kind="ok">Published. To correct a mark, select <strong>Unpublish</strong> at the top, change it, then publish again.</Banner>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>
            Type each team's total from the marked paper. Enter moves to the next team. Marks appear on the organiser leaderboard as soon as you save, and on the public one after you publish.
          </p>
        )}
        <div className="row wrap">
          <input className="input" style={{ maxWidth: 280 }} placeholder="Find a team" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find a team" />
          <div className="spacer" />
          <button data-tip="Download these marks as a spreadsheet" className="btn" onClick={exportCsv}><Download /> CSV</button>
          {!published && <button data-tip="Save the marks you typed. Teams do not see them yet." className="btn" onClick={save} disabled={busy || changed.length === 0 || bad}><Save /> Save{changed.length ? ` ${changed.length}` : ''}</button>}
          {bad && <span className="small" style={{ color: 'var(--err)' }} role="alert">Marks must be between 0 and {max}.</span>}
          {!published && <button className="btn accent" onClick={publish} disabled={busy || changed.length > 0 || entered === 0} data-tip={changed.length ? 'Save your changes first' : 'Show these marks to teams on the leaderboard'}><Send /> Publish marks</button>}
        </div>
      </div>
      <table className="table">
        <thead><tr><th>Team</th><th>College</th><th className="num" style={{ width: 140 }}>Marks / {max}</th><th>Last entered</th></tr></thead>
        <tbody>
          {teams.map((t, i) => {
            const v = valueOf(t);
            const dirty = t.id in draft && draft[t.id] !== '';
            return (
              <tr key={t.id}>
                <td><span className="mono xs muted">{t.code}</span> <strong>{t.name}</strong></td>
                <td className="small muted">{t.college}</td>
                <td className="num">
                  <input
                    ref={(el) => { inputs.current[i] = el; }}
                    className="input mono"
                    style={{ width: 100, textAlign: 'right', borderColor: invalid(v) ? 'var(--err)' : dirty ? 'var(--accent)' : undefined }}
                    type="number" inputMode="decimal" min={0} max={max} step={0.5}
                    value={v}
                    disabled={published || busy}
                    aria-label={`Marks for ${t.name}`}
                    aria-invalid={invalid(v)}
                    onChange={(e) => setDraft((d) => ({ ...d, [t.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const next = inputs.current[i + (e.shiftKey ? -1 : 1)];
                        if (next) { next.focus(); next.select(); } else void save();
                      }
                    }}
                  />
                </td>
                <td className="xs muted">{t.marks !== null ? `${t.enteredBy ?? ''}${t.updatedAt ? ` · ${new Date(t.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}` : '—'}</td>
              </tr>
            );
          })}
          {teams.length === 0 && <tr><td colSpan={4} className="empty">{filter ? 'No team matches.' : 'No verified teams yet.'}</td></tr>}
        </tbody>
      </table>
    </section>
  );
}
