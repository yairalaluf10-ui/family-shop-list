import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { useToast } from "../components/Toast";
import { errorMessage } from "../errors";
import { parseToken } from "../logic";
import { getDisplayName, getSavedGroups, saveGroup, setDisplayName } from "../storage";
import { he } from "../strings";

export default function Home() {
  const nav = useNavigate();
  const toast = useToast();
  const [groupName, setGroupName] = useState("");
  const [displayName, setName] = useState(getDisplayName());
  const [link, setLink] = useState("");
  const [errors, setErrors] = useState<{ group?: string; name?: string; link?: string }>({});
  const [busy, setBusy] = useState(false);
  const groups = getSavedGroups();

  async function create(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!groupName.trim()) next.group = he.required;
    if (!displayName.trim()) next.name = he.required;
    setErrors(next);
    if (next.group || next.name || busy) return;
    setBusy(true);
    try {
      const g = await api.createGroup(groupName.trim(), displayName.trim());
      setDisplayName(displayName);
      saveGroup({ token: g.token, name: g.name });
      nav(`/g/${g.token}`);
    } catch (err) {
      toast.show(errorMessage(err), "error");
      setBusy(false);
    }
  }

  function join(e: FormEvent) {
    e.preventDefault();
    const token = parseToken(link);
    if (!token) return setErrors({ link: he.badLink });
    nav(`/g/${token}`);
  }

  return (
    <main className="page">
      <header className="hero">
        <h1>{he.appName}</h1>
        <p className="muted">{he.tagline}</p>
      </header>

      <form className="card" onSubmit={create} noValidate>
        <h2>{he.createTitle}</h2>
        <label className="field">
          <span>
            {he.groupName} <b aria-hidden="true" className="req">*</b>
          </span>
          <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder={he.groupNamePlaceholder} maxLength={80} autoComplete="off" aria-invalid={!!errors.group} aria-describedby="e-group" />
          <small id="e-group" className="field-error" role="alert">
            {errors.group}
          </small>
        </label>
        <label className="field">
          <span>
            {he.yourName} <b aria-hidden="true" className="req">*</b>
          </span>
          <input value={displayName} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="nickname" aria-invalid={!!errors.name} aria-describedby="e-name" />
          <small id="e-name" className="field-error" role="alert">
            {errors.name}
          </small>
        </label>
        <button className="btn btn-primary btn-block" disabled={busy}>
          {he.createButton}
        </button>
      </form>

      <form className="card" onSubmit={join} noValidate>
        <h2>{he.joinTitle}</h2>
        <label className="field">
          <span className="sr-only">{he.linkPlaceholder}</span>
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder={he.linkPlaceholder} autoComplete="off" inputMode="url" autoCapitalize="none" autoCorrect="off" aria-invalid={!!errors.link} aria-describedby="e-link" dir="ltr" />
          <small id="e-link" className="field-error" role="alert">
            {errors.link}
          </small>
        </label>
        <button className="btn btn-secondary btn-block">{he.joinButton}</button>
      </form>
      <p className="muted center">{he.joinHint}</p>

      {groups.length > 0 && (
        <section aria-labelledby="my-groups">
          <h2 id="my-groups" className="section-title">
            {he.myGroups}
          </h2>
          <ul className="plain-list">
            {groups.map((g) => (
              <li key={g.token}>
                <Link className="group-row" to={`/g/${g.token}`}>
                  <span className="group-row-name">{g.name}</span>
                  <span aria-hidden="true" className="chev">‹</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
