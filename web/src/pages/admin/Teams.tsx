import { useMemo, useState } from 'react';
import { Download, FileUp, KeyRound, Pencil, Plus, Printer, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { useSession } from '../../lib/session';
import { Banner, Dialog, ErrorState, Loading, useConfirm, useToast } from '../../components/ui';
import { ago, statusClass } from '../../lib/format';
import { AvatarPicker, TeamAvatar } from '../../lib/avatars';

type Creds = { teamCode: string; teamName: string; members: { name: string; username: string; password: string }[] }[];

export default function Teams() {
  const toast = useToast();
  const confirm = useConfirm();
  const { user } = useSession();
  const staff = user?.role === 'admin';
  const { data, error, loading, reload } = useResource<any[]>('/api/admin/teams', { topics: (t) => t === 'staff', pollMs: 20000 });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [creds, setCreds] = useState<Creds | null>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [filter, setFilter] = useState('');

  const teams = data ?? [];
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? teams.filter((t) => `${t.code} ${t.name} ${t.college} ${t.members.map((m: any) => m.name).join(' ')}`.toLowerCase().includes(q)) : teams;
  }, [teams, filter]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;

  const setStatus = async (t: any, status: string) => {
    if (status === 'rejected' || status === 'withdrawn') {
      const c = await confirm({ title: `Mark ${t.name} as ${status}?`, body: 'The team is signed out and leaves the rounds and leaderboards. Its scores are kept: set it back to Verified to bring it back.', confirm: `Mark ${status}`, danger: true });
      if (!c.ok) return;
    }
    try {
      await api.patch(`/api/admin/teams/${t.id}`, { status });
      toast(`${t.code} ${status}`, 'ok');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const setPaid = async (t: any, feePaid: boolean) => {
    try {
      await api.patch(`/api/admin/teams/${t.id}`, { feePaid });
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const issue = async (ids: string[], resetExisting: boolean) => {
    if (resetExisting) {
      const c = await confirm({
        title: `Reset passwords for ${ids.length} team${ids.length === 1 ? '' : 's'}?`,
        body: 'Each team gets a new password for its team login and is signed out everywhere. Old slips stop working.',
        confirm: 'Reset and generate',
        danger: true,
      });
      if (!c.ok) return;
    }
    try {
      const out: Creds = await api.post('/api/admin/teams/credentials', { teamIds: ids, resetExisting });
      setCreds(out);
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const counts: Record<string, number> = {};
  for (const t of teams) counts[t.status] = (counts[t.status] ?? 0) + 1;
  const missing = teams.filter((t) => t.status === 'verified' && !t.login?.hasCredentials);

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0, alignItems: 'center' }}>
        <div>
          <h1>Teams</h1>
          <p className="sub">{teams.length} registered · {counts.verified ?? 0} verified · {counts.registered ?? 0} awaiting verification</p>
        </div>
        <span className="spacer" />
        {staff && (
          <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <button data-tip="Add many teams at once from a spreadsheet" className="btn" onClick={() => setImporting(true)}><FileUp /> Import Excel</button>
            <button data-tip="Add one team by hand" className="btn primary" onClick={() => setAdding(true)}><Plus /> Add team</button>
          </div>
        )}
      </div>

      {staff && missing.length > 0 && (
        <Banner kind="warn">
          <span className="grow">{missing.length} verified team{missing.length === 1 ? ' has' : 's have'} no team password yet.</span>
          <button data-tip="Create passwords for the verified teams that have none" className="btn sm accent" onClick={() => issue(missing.map((t) => t.id), false)}><KeyRound /> Generate their credentials</button>
        </Banner>
      )}

      <section className="panel">
        <div className="panel-head">
          <input className="input sm" style={{ maxWidth: 280 }} placeholder="Search teams, colleges, members" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search teams" />
          <span className="spacer" />
          {staff && (
            <>
              {sel.size === 0 ? <span className="xs muted">Tick teams to manage their passwords</span> : <>
              <span className="xs muted">{sel.size} selected</span>
              <button data-tip="Create passwords for ticked teams that have none" className="btn sm" disabled={!sel.size} onClick={() => issue([...sel], false)}><KeyRound /> Generate missing passwords</button>
              <button data-tip="Give ticked teams new passwords. Their old ones stop working." className="btn sm danger" disabled={!sel.size} onClick={() => issue([...sel], true)}>Reset passwords</button>
              </>}
            </>
          )}
        </div>
        {teams.length === 0 ? (
          <p className="empty">No teams yet. Add one, or import your registration spreadsheet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {staff && <th style={{ width: 36 }}><input type="checkbox" aria-label="Select all" checked={sel.size === shown.length && shown.length > 0} onChange={(e) => setSel(e.target.checked ? new Set(shown.map((t) => t.id)) : new Set())} /></th>}
                  <th>Code</th><th>Team</th><th>Login</th><th>Members</th><th>Fee</th><th>Status</th><th>Online</th>{staff && <th />}
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.id}>
                    {staff && <td><input type="checkbox" aria-label={`Select ${t.name}`} checked={sel.has(t.id)} onChange={() => toggle(t.id)} /></td>}
                    <td className="mono">{t.code}</td>
                    <td><div className="row"><TeamAvatar avatar={t.avatar} name={t.name} size={32} /><div><strong>{t.name}</strong><div className="xs muted">{t.college}{t.isHostCollege ? ' · host' : ''}</div></div></div></td>
                    <td className="small nowrap"><span className="mono">{t.login?.username ?? '—'}</span>{t.login && !t.login.hasCredentials && <div className="xs" style={{ color: 'var(--warn)' }}>no password</div>}</td>
                    <td className="small">{t.members.filter((m: any) => m.active).map((m: any) => <div key={m.id}>{m.name}{m.isLeader && <span className="xs muted"> · lead</span>}</div>)}</td>
                    <td className="small nowrap">
                      <span className="mono">₹{t.feeAmount}</span>{' '}
                      {staff ? (
                        <label className="check xs" style={{ marginLeft: 6 }}><input type="checkbox" checked={t.feePaid} onChange={(e) => setPaid(t, e.target.checked)} /> paid</label>
                      ) : t.feePaid ? <span className="status ok">paid</span> : <span className="status warn">due</span>}
                    </td>
                    <td>
                      {staff ? (
                        <select className="select sm" style={{ width: 128 }} value={t.status} onChange={(e) => setStatus(t, e.target.value)} aria-label={`Status of ${t.name}`}>
                          <option value="registered">Registered</option>
                          <option value="verified">Verified</option>
                          <option value="rejected">Rejected</option>
                          <option value="withdrawn">Withdrawn</option>
                        </select>
                      ) : <span className={`status ${statusClass(t.status)}`}>{t.status}</span>}
                    </td>
                    <td className="small">{t.activeSessions ? <span className="status ok">{t.activeSessions} online</span> : <span className="muted xs">{t.lastSeenAt ? ago(t.lastSeenAt) : 'never'}</span>}</td>
                    {staff && <td className="right"><button data-tip="Correct this team’s name, college or members" className="btn sm" aria-label={`Edit ${t.name}`} onClick={() => setEditing(t)}><Pencil /> Edit</button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {adding && <AddTeamDialog onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); void reload(); void issue([id], false); }} onSaved={() => { setAdding(false); void reload(); }} />}
      {editing && <EditTeamDialog team={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
      {importing && <ImportDialog existing={teams.filter((t) => t.status !== 'rejected').map((t) => t.name)} onClose={() => setImporting(false)} onDone={(ids, gen) => { setImporting(false); void reload(); if (gen && ids.length) void issue(ids, false); }} />}
      {creds && <CredentialSlips creds={creds} onClose={() => setCreds(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add one team
// ---------------------------------------------------------------------------
function AddTeamDialog({ onClose, onCreated, onSaved }: { onClose: () => void; onCreated: (id: string) => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ teamName: '', college: '', isHostCollege: false, contactEmail: '', contactPhone: '', verify: true, feePaid: false });
  const [members, setMembers] = useState(['', '']);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async (withCreds: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      const t = await api.post('/api/admin/teams', { ...f, members: members.filter((m) => m.trim()).map((name) => ({ name })) });
      toast(`${t.code} ${t.name} added`, 'ok');
      if (withCreds) onCreated(t.id);
      else onSaved();
    } catch (e: any) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Dialog
      title="Add team"
      wide
      onClose={onClose}
      footer={
        <>
          <button data-tip="Close without adding anything" className="btn" onClick={onClose}>Cancel</button>
          <button data-tip="Add the team without a password for now" className="btn" disabled={busy} onClick={() => save(false)}>Add</button>
          <button data-tip="Add the team and show its login and password" className="btn primary" disabled={busy} onClick={() => save(true)}><KeyRound /> Add and generate credentials</button>
        </>
      }
    >
      <div className="stack" style={{ gap: 16 }}>
        <div className="config-grid">
          <div className="field"><label htmlFor="tn">Team name</label><input id="tn" className="input" value={f.teamName} onChange={(e) => set('teamName', e.target.value)} /></div>
          <div className="field"><label htmlFor="tc">College</label><input id="tc" className="input" value={f.college} onChange={(e) => set('college', e.target.value)} /></div>
          <div className="field"><label htmlFor="te">Contact email</label><input id="te" className="input" type="email" value={f.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} /></div>
          <div className="field"><label htmlFor="tp">Contact phone</label><input id="tp" className="input" value={f.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} /></div>
        </div>
        <MemberFields members={members.map((name) => ({ name }))} onChange={(ms) => setMembers(ms.map((m) => m.name))} label="Members (first is the team leader)" />
        <div className="row" style={{ gap: 20, flexWrap: 'wrap' }}>
          <label className="check"><input type="checkbox" checked={f.isHostCollege} onChange={(e) => set('isHostCollege', e.target.checked)} /> Host college (PCCOER)</label>
          <label className="check"><input type="checkbox" checked={f.feePaid} onChange={(e) => set('feePaid', e.target.checked)} /> Fee paid</label>
          <label className="check"><input type="checkbox" checked={f.verify} onChange={(e) => set('verify', e.target.checked)} /> Mark verified</label>
        </div>
        {err && <Banner kind="err">{err}</Banner>}
      </div>
    </Dialog>
  );
}

type Member = { id?: string; name: string };
function MemberFields({ members, onChange, label }: { members: Member[]; onChange: (m: Member[]) => void; label: string }) {
  return (
    <div className="field">
      <span className="label">{label}</span>
      {members.map((m, i) => (
        <div className="row" key={i}>
          <span className="mono xs muted" style={{ width: 18 }}>{i + 1}</span>
          <input className="input" value={m.name} placeholder="Full name" aria-label={`Member ${i + 1}`} onChange={(e) => onChange(members.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          {members.length > 1 && <button data-tip="Remove this member" className="btn ghost icon" aria-label={`Remove member ${i + 1}`} onClick={() => onChange(members.filter((_, j) => j !== i))}><Trash2 /></button>}
        </div>
      ))}
      {members.length < 4 && <button data-tip="Add another member, up to 4" className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => onChange([...members, { name: '' }])}><Plus /> Add member</button>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Edit one team
// ---------------------------------------------------------------------------
function EditTeamDialog({ team, onClose, onSaved }: { team: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState<string>(team.name);
  const [college, setCollege] = useState<string>(team.college);
  const [avatar, setAvatar] = useState<string | null>(team.avatar);
  const [members, setMembers] = useState<Member[]>(team.members.filter((m: any) => m.active).map((m: any) => ({ id: m.id, name: m.name })));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      // A row left empty was never filled in; emptying an existing name is a mistake the server reports.
      await api.patch(`/api/admin/teams/${team.id}`, { name, college, ...(avatar !== team.avatar ? { avatar } : {}), members: members.filter((m) => m.id || m.name.trim()) });
      toast(`${team.code} saved`, 'ok');
      onSaved();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={`Edit team · ${team.code}`}
      wide
      onClose={onClose}
      footer={
        <>
          <button data-tip="Close without changing the team" className="btn" onClick={onClose}>Cancel</button>
          <button data-tip="Save these details. Login, password and scores stay the same." className="btn primary" disabled={busy} onClick={save}>Save team</button>
        </>
      }
    >
      <div className="stack" style={{ gap: 16 }}>
        <div className="config-grid">
          <div className="field"><label htmlFor="en">Team name</label><input id="en" className="input" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="field"><label htmlFor="ec">College</label><input id="ec" className="input" maxLength={120} value={college} onChange={(e) => setCollege(e.target.value)} /></div>
        </div>
        <MemberFields members={members} onChange={setMembers} label="Members" />
        <div className="field"><span className="label">Logo <span className="muted">(teams can also choose it themselves)</span></span><AvatarPicker value={avatar} onChange={setAvatar} /></div>
        {err && <Banner kind="err">{err}</Banner>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// CSV import
// ---------------------------------------------------------------------------
const TEMPLATE = 'team_name,college,host_college,contact_email,contact_phone,member1,member2,member3,member4,fee_paid\nNull Pointers,"PCCOER, Ravet",yes,leader@example.com,9876543210,Aarav Sharma,Sneha Verma,Rohan Kulkarni,,yes\n';

/** Small RFC-4180 style parser: quoted fields, escaped quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const yes = (v: string | undefined) => /^(y|yes|true|1|paid)$/i.test((v ?? '').trim());

function toTeams(rows: string[][]) {
  const [head, ...body] = rows;
  if (!head) return [];
  const idx = (names: string[]) => head.findIndex((h) => names.includes(h.trim().toLowerCase().replace(/[\s-]+/g, '_')));
  const col = {
    name: idx(['team_name', 'team', 'name']),
    college: idx(['college', 'institute']),
    host: idx(['host_college', 'host', 'is_host_college']),
    email: idx(['contact_email', 'email', 'leader_email']),
    phone: idx(['contact_phone', 'phone', 'leader_phone', 'mobile']),
    paid: idx(['fee_paid', 'paid']),
    members: head.map((h, i) => (/^member_?\d|^member$|^participant_?\d/i.test(h.trim().replace(/\s+/g, '_')) ? i : -1)).filter((i) => i >= 0),
  };
  return body.map((r, i) => ({ r, row: i + 2 })).filter(({ r }) => r.some((x) => x.trim())).map(({ r, row }) => ({
    row,
    teamName: (r[col.name] ?? '').trim(),
    college: (r[col.college] ?? '').trim(),
    isHostCollege: yes(r[col.host]),
    contactEmail: (r[col.email] ?? '').trim(),
    contactPhone: (r[col.phone] ?? '').trim(),
    feePaid: yes(r[col.paid]),
    members: col.members.map((i) => (r[i] ?? '').trim()).filter(Boolean).map((name) => ({ name })),
  }));
}

/** The same rules the server applies, shown before anything is added. */
function rowProblems(teams: ReturnType<typeof toTeams>, existing: string[]) {
  const seen = new Map(existing.map((n) => [n.toLowerCase(), 'already registered']));
  return teams.map((t) => {
    const p: string[] = [];
    if (t.teamName.length < 2) p.push('team name is missing');
    else if (t.teamName.length > 40) p.push('team name is over 40 characters');
    const same = seen.get(t.teamName.toLowerCase());
    if (t.teamName && same) p.push(`team name is ${same}`);
    else seen.set(t.teamName.toLowerCase(), `the same as row ${t.row}`);
    if (t.college.length < 2) p.push('college is missing');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t.contactEmail)) p.push('contact email is missing or wrong');
    if (!/^[+0-9 ()-]{7,20}$/.test(t.contactPhone)) p.push('contact phone is missing or wrong');
    if (t.members.length < 2 || t.members.length > 4) p.push(`${t.members.length} member${t.members.length === 1 ? '' : 's'} (2 to 4 needed)`);
    if (t.members.some((m) => m.name.length < 2)) p.push('a member name is too short');
    return p;
  });
}

function ImportDialog({ existing, onClose, onDone }: { existing: string[]; onClose: () => void; onDone: (ids: string[], generate: boolean) => void }) {
  const [text, setText] = useState('');
  const [verify, setVerify] = useState(true);
  const [generate, setGenerate] = useState(true);
  const [results, setResults] = useState<Record<number, { ok: boolean; msg: string; id?: string }>>({});
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  // Names registered before this import, so the teams it adds are not reported as repeats.
  const [before] = useState(existing);
  const teams = useMemo(() => toTeams(sheet ?? parseCsv(text)), [sheet, text]);
  const problems = useMemo(() => rowProblems(teams, before), [teams, before]);
  const wrong = problems.filter((p) => p.length).length;
  const finished = Object.keys(results).length === teams.length && teams.length > 0;

  const load = async (file: File | undefined) => {
    if (!file) return;
    setResults({});
    setErr(null);
    setText('');
    setSheet(null);
    setFileName(file.name);
    try {
      if (/\.csv$/i.test(file.name)) setText(await file.text());
      else {
        const { rows } = await api.post<{ rows: string[][] }>('/api/admin/teams/file', file);
        setSheet(rows);
        if (!toTeams(rows).length) setErr('No teams were found. The first row must hold the headings and the teams go below it.');
      }
    } catch (e) {
      setErr(errorMessage(e));
    }
  };
  const run = async () => {
    setBusy(true);
    const out: typeof results = {};
    for (let i = 0; i < teams.length; i++) {
      try {
        const t = await api.post('/api/admin/teams', { ...teams[i], verify });
        out[i] = { ok: true, msg: `${t.code} created`, id: t.id };
      } catch (e: any) {
        out[i] = { ok: false, msg: errorMessage(e) };
      }
      setResults({ ...out });
    }
    setBusy(false);
  };
  const ids = Object.values(results).filter((r) => r.ok && r.id).map((r) => r.id!);
  return (
    <Dialog
      title="Import teams from Excel"
      wide
      onClose={onClose}
      footer={
        finished ? (
          <button data-tip={generate && ids.length ? 'Show the new logins and passwords. You see them only once.' : 'Close this box'} className="btn primary" onClick={() => onDone(ids, generate)}>{generate && ids.length ? <><KeyRound /> Show credentials for {ids.length} team{ids.length === 1 ? '' : 's'}</> : 'Done'}</button>
        ) : (
          <>
            <button data-tip="Close without adding anything" className="btn" onClick={onClose}>Cancel</button>
            <button data-tip={wrong ? 'Correct the rows marked in red first' : 'Add every team listed below'} className="btn primary" disabled={busy || teams.length === 0 || wrong > 0} onClick={run}>{busy ? 'Importing…' : `Import ${teams.length} team${teams.length === 1 ? '' : 's'}`}</button>
          </>
        )
      }
    >
      <div className="stack" style={{ gap: 14 }}>
        <p className="small muted">
          Use an Excel (.xlsx) or CSV file with one team per row. Headings in the first row: <span className="mono xs">team_name, college, host_college, contact_email, contact_phone, member1…member4, fee_paid</span>. This only adds teams; it never changes the ones you have.
        </p>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <label data-tip="Pick the team list (.xlsx or .csv) from this computer" className="btn"><FileUp /> Choose Excel file<input type="file" accept=".xlsx,.csv,text/csv" hidden disabled={busy} onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ''; }} /></label>
          <a data-tip="Download an example file to fill in" className="btn ghost" href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`} download="anvay-teams-template.csv"><Download /> Template</a>
          <span className="spacer" />
          <label className="check"><input type="checkbox" checked={verify} onChange={(e) => setVerify(e.target.checked)} /> Mark verified</label>
          <label className="check"><input type="checkbox" checked={generate} onChange={(e) => setGenerate(e.target.checked)} /> Generate credentials after import</label>
        </div>
        {!sheet && <textarea className="textarea mono" style={{ minHeight: 110 }} placeholder="…or paste CSV here" value={text} onChange={(e) => { setText(e.target.value); setSheet(null); setErr(null); setFileName(''); setResults({}); }} aria-label="CSV text" />}
        {fileName && <p className="small"><strong>{fileName}</strong> <span className="muted">· {teams.length} team{teams.length === 1 ? '' : 's'}</span></p>}
        {err && <Banner kind="err">{err}</Banner>}
        {wrong > 0 && !finished && !busy && <Banner kind="err">{wrong} row{wrong === 1 ? ' needs' : 's need'} correcting. Fix the file and choose it again. Nothing has been added.</Banner>}
        {teams.length > 0 && (
          <div className="panel" style={{ maxHeight: 280, overflow: 'auto' }}>
            <table className="table">
              <thead><tr><th>Row</th><th>Team</th><th>College</th><th>Members</th><th>Check</th></tr></thead>
              <tbody>
                {teams.map((t, i) => (
                  <tr key={i}>
                    <td className="mono xs">{t.row}</td>
                    <td><strong>{t.teamName || '—'}</strong>{t.isHostCollege && <span className="xs muted"> · host</span>}</td>
                    <td className="small">{t.college || '—'}</td>
                    <td className="small">{t.members.map((m) => m.name).join(', ') || '—'}</td>
                    <td className="small">{results[i] ? <span className={`status ${results[i]!.ok ? 'ok' : 'err'}`} title={results[i]!.msg}>{results[i]!.ok ? results[i]!.msg : results[i]!.msg.slice(0, 60)}</span> : problems[i]!.length ? <span className="err-text">{problems[i]!.join('; ')}</span> : <span className="muted xs">ready</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Credential slips: shown once, printable, downloadable.
// ---------------------------------------------------------------------------
function CredentialSlips({ creds, onClose }: { creds: Creds; onClose: () => void }) {
  const confirm = useConfirm();
  const loginUrl = `${location.origin}/login`;
  const withPw = creds.filter((t) => t.members.length > 0);
  const csv = useMemo(() => {
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const lines = ['team_code,team_name,username,password'];
    for (const t of withPw) for (const m of t.members) lines.push([t.teamCode, t.teamName, m.username, m.password].map(esc).join(','));
    return lines.join('\n') + '\n';
  }, [withPw]);
  const close = async () => {
    const c = await confirm({ title: 'Close credentials?', body: 'Passwords are stored only as hashes and cannot be shown again. Make sure you printed or downloaded them. You can always reset a team’s passwords later.', confirm: 'Close' });
    if (c.ok) onClose();
  };
  return (
    <div className="slips-overlay" role="dialog" aria-label="Team credentials">
      <div className="slips-bar no-print">
        <div>
          <h2>Credentials for {withPw.length} team{withPw.length === 1 ? '' : 's'}</h2>
          <p className="xs muted">Shown once. Print the slips and cut along the dashed lines, or download the CSV.</p>
        </div>
        <span className="spacer" />
        <a data-tip="Download these logins and passwords. Keep the file private." className="btn" href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`} download={`anvay-credentials-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`}><Download /> CSV</a>
        <button data-tip="Print one slip for each team" className="btn primary" onClick={() => window.print()}><Printer /> Print slips</button>
        <button data-tip="Close. The passwords cannot be shown again." className="btn" onClick={close}>Done</button>
      </div>
      {creds.length > withPw.length && <p className="small muted no-print" style={{ padding: '0 24px' }}>{creds.length - withPw.length} team(s) already had passwords for every member. Use “Reset passwords” to issue new ones.</p>}
      <div className="slips">
        {withPw.map((t) => (
          <article className="slip" key={t.teamCode}>
            <header>
              <span className="slip-brand">ANVAY <span lang="sa">अन्वय</span></span>
              <span className="mono slip-code">{t.teamCode}</span>
            </header>
            <h3>{t.teamName}</h3>
            <table>
              <thead><tr><th>Team login</th><th>Password</th></tr></thead>
              <tbody>
                {t.members.map((m) => (
                  <tr key={m.username}><td className="mono">{m.username}</td><td className="mono"><strong>{m.password}</strong></td></tr>
                ))}
              </tbody>
            </table>
            <footer>Sign in at <span className="mono">{loginUrl}</span> · One login for the whole team; signing in on another device signs out the first. Keep this slip private.</footer>
          </article>
        ))}
      </div>
    </div>
  );
}
