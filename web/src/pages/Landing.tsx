import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { useResource } from "../lib/live";
import { useSession } from "../lib/session";
import { Brand } from "../components/TopBar";
import { RoundStatus } from "../components/ui";
import { clock } from "../lib/format";

const ROUND_NOTE: Record<string, string> = {
  quiz: "Multiple choice · on screen",
  code: "Debugging · Judge0 evaluated",
  blind: "One member · random language",
  manual: "Pen and paper · faculty marked",
  relay: "Whole team · timed hand-offs",
  sprint: "Tie-breaker only",
};

export default function Landing() {
  const { user } = useSession();
  const { data } = useResource<any>("/api/public/event", {
    topics: (t) => t === "round",
  });
  const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  const totalPrize =
    data?.prizes?.reduce((s: number, p: any) => s + p.amount, 0) ?? 0;
  return (
    <div className="landing">
      <header className="topbar landing-bar">
        <Brand />
        <div className="spacer" />
        {data?.finalPublished && (
          <Link className="btn ghost" to="/results">
            Results
          </Link>
        )}
        {user ? (
          <Link
            className="btn primary"
            to={user.role === "participant" ? "/app" : "/admin"}
          >
            Open dashboard <ArrowRight />
          </Link>
        ) : (
          <Link className="btn primary" to="/login">
            Sign in
          </Link>
        )}
      </header>

      <section className="hero">
        <div>
          <p className="eyebrow">
            {data?.organiser ??
              "Technospark Club, Department of Information Technology, PCCOER, Ravet"}
          </p>
          <h1 className="hero-title">
            ANVAY{" "}
            <span lang="sa" className="hero-deva">
              अन्वय
            </span>
          </h1>
          <p className="hero-tag">Ignite the impossible.</p>
          <p className="hero-copy">
            A five-round team programming contest: rapid technical questions,
            broken code to repair, blind coding, reverse-engineering logic on
            paper, and a relay where the keyboard changes hands against the
            clock.
          </p>
        </div>
        <dl className="facts">
          <div>
            <dt>Teams</dt>
            <dd>
              {data ? `${data.teamSize.min}–${data.teamSize.max} members` : "—"}
            </dd>
          </div>
          <div>
            <dt>Entry per team</dt>
            <dd>
              {data
                ? `${inr(data.fees.host)} / ${inr(data.fees.external)}`
                : "—"}
              <span className="xs muted fact-note">
                PCCOER / other colleges
              </span>
            </dd>
          </div>
          <div>
            <dt>Prize pool</dt>
            <dd>{data ? inr(totalPrize) : "—"}</dd>
          </div>
          <div>
            <dt>Registered</dt>
            <dd className="num">
              {data ? `${data.registered} of ${data.capacity} places` : "—"}
            </dd>
          </div>
        </dl>
      </section>

      <section className="landing-grid">
        <div>
          <h2 className="section-title">Rounds</h2>
          <ol className="round-list">
            {data?.rounds?.map((r: any) => (
              <li key={r.key}>
                <span className="round-no mono">
                  {r.key === "tiebreak" ? "TB" : String(r.seq).padStart(2, "0")}
                </span>
                <div className="round-main">
                  <div className="row">
                    <strong>{r.title}</strong>
                  </div>
                  <p className="muted small">{r.briefing}</p>
                </div>
                <div className="round-meta small">
                  <span className="muted">{ROUND_NOTE[r.kind]}</span>
                  <span className="muted mono">{clock(r.durationSec)}</span>
                  {r.status !== "draft" && <RoundStatus status={r.status} />}
                </div>
              </li>
            )) ?? <li className="muted">Loading rounds…</li>}
          </ol>
        </div>
        <aside>
          <h2 className="section-title">Prizes</h2>
          <table className="prize-table">
            <tbody>
              {data?.prizes?.map((p: any) => (
                <tr key={p.place}>
                  <th scope="row">{p.label}</th>
                  <td className="num mono">{inr(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small" style={{ marginTop: 16 }}>
            Venue: {data?.venue ?? "—"}
            {data?.eventDate ? ` · ${data.eventDate}` : ""}
          </p>
        </aside>
      </section>
      <footer className="landing-foot small muted">
        ANVAY · Technospark Club · PCCOER, Ravet
      </footer>
    </div>
  );
}
