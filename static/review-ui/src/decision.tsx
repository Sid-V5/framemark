import { useState } from 'react';
import type { FormEvent } from 'react';
import { cutIdentity, formatTimecode } from '@framemark/core';
import type { ReviewRole, Version } from '@framemark/core';
import { api } from './api';
import type { GateSetup, Review, ReviewNote } from './api';
import { errorMessage } from './ui';

type Transition = GateSetup['transitions'][number];

export function DecisionView({ review, latest, busy, playingLatest, attached, triageCount, triageHasBlockers, onTriage, onNote, onLatest,
  onSign, onEdit, onAttach, onTransition, onRefresh, onNextCut }: {
  review: Review; latest: Version; busy: boolean; playingLatest: boolean; attached?: boolean; triageCount: number; triageHasBlockers: boolean;
  onTriage: () => void; onNote: (note: ReviewNote) => void; onLatest: () => void; onSign: (roleId: string) => void;
  onEdit: (roles: ReviewRole[]) => Promise<void>; onAttach: () => void; onTransition: (transition: Transition) => void;
  onRefresh: () => void; onNextCut: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const gate = review.approval;
  const notes = new Map(review.notes.map((note) => [note.id, note]));
  const cuts = new Map(review.versions.map((cut) => [cut.id, cut]));
  const role = gate.roles.find(({ canSign }) => canSign);
  const blocking = gate.blockers[0] && notes.get(gate.blockers[0].noteId);
  const nextDemo = review.demo && latest.id === 'cut-v1' ? 2 : review.demo && latest.id === 'cut-v2' ? 3 : undefined;
  const supersededCut = gate.superseded && cuts.get(gate.superseded.versionId);
  const transition = review.transitions?.length === 1 ? review.transitions[0] : undefined;
  const triageLabel = `Review ${triageCount} ${triageCount === 1 ? 'note' : 'notes'} on ${latest.label}`;
  const action = triageHasBlockers ? { label: triageLabel, run: onTriage }
    : nextDemo ? { label: `Load demo Cut v${nextDemo}`, run: onNextCut }
      : blocking ? { label: 'Review first P0 blocker', run: () => onNote(blocking) }
        : role && !playingLatest ? { label: `Open ${latest.label} to sign off`, run: onLatest }
          : role ? { label: `Sign off as ${role.name}`, run: () => onSign(role.id) }
            : gate.allowed && transition ? { label: transition.name, run: () => onTransition(transition) }
              : gate.allowed && !!review.transitions?.length ? { label: 'Choose Jira transition', run: () => setChoosing(!choosing) }
                : gate.allowed && !attached ? { label: 'Attach approval record', run: onAttach }
                  : !gate.allowed && triageCount ? { label: triageLabel, run: onTriage } : undefined;
  const statusDiverged = review.statusCategory === 'done' && !gate.allowed;
  return <section className="decision-panel" aria-label="Release decision">
    <div className="decision-top">
      <div>
        <div className="decision-label">Latest registered cut <strong>{latest.label}</strong>
          {review.status && <span className="decision-status">Jira: {review.status}</span>}</div>
        <div className="decision-pills" aria-label="Approval readiness">
          <span className={gate.blockers.length ? 'approval-blocked' : 'approval-ready'}>{gate.blockers.length} P0</span>
          {gate.roles.map((item) => <span className={item.signed ? 'approval-ready' : 'pending-role'} key={item.id}
            title={item.assignee}>{item.name} · {item.signed ? 'Signed' : 'Pending'}</span>)}
        </div>
      </div>
      {action && <button className="button primary" disabled={busy} onClick={action.run}>{action.label}</button>}
    </div>
    {statusDiverged && <p className="decision-banner" role="status">Jira status is {review.status ?? 'Done'}, but {latest.label} is not approved yet. New cuts require fresh sign-offs.</p>}
    {supersededCut && <p className="decision-banner" role="status">{latest.label} is now current. Sign-offs on earlier cuts,
      including {supersededCut.label}, are superseded.</p>}
    {!!gate.blockers.length && <ul className="decision-blockers">
      {gate.blockers.map((blocker) => {
        const note = notes.get(blocker.noteId);
        const cut = note && cuts.get(note.versionId);
        return <li key={blocker.noteId}>{note && cut ? <button className="text-button" disabled={busy}
          onClick={() => onNote(note)}>{blocker.key} · {cut.label} · {formatTimecode(note.frame, cut.fps, cut.dropFrame)}</button>
          : <strong>{blocker.key}</strong>}<span>{blocker.reason === 'open' ? 'Open' : 'Needs re-check'}{note && ` · ${note.body}`}</span></li>;
      })}
    </ul>}
    {gate.allowed && <p className="decision-ready" role="status">Ready for Jira approval.</p>}
    {gate.canSign && !role && <p className="decision-ready">{gate.message} Assigned reviewers can sign from this panel.</p>}
    {!cutIdentity(latest) && <p className="decision-ready">Select this video under Add Jira attachment again to record its SHA-256 fingerprint.</p>}
    {choosing && gate.allowed && <ul className="transition-list" aria-label="Jira transitions">
      {review.transitions?.map((item) => <li key={item.id}><button className="button" disabled={busy} onClick={() => {
        setChoosing(false); onTransition(item);
      }}>{item.name}{item.destination && item.name !== item.destination ? ` → ${item.destination}` : ''}</button></li>)}
    </ul>}
    <div className="decision-tools">
      <details className="signoff-history">
        <summary>Approval history</summary>
        <p className="cut-hash">SHA-256 <code>{cutIdentity(latest)?.replace('sha256:', '') ?? 'pending'}</code></p>
        {gate.signOffHistory.length ? <ul>{gate.signOffHistory.map((sign) => <li key={JSON.stringify([sign.versionId, sign.roleId])}>
          <strong>{sign.roleName ?? 'Legacy sign-off'}</strong> · {sign.reviewer} · {cuts.get(sign.versionId)?.label}
          {' · '}<time dateTime={sign.signedAt}>{new Date(sign.signedAt).toLocaleString()}</time>
          {sign.supersededBy && <> · Superseded by {cuts.get(sign.supersededBy)?.label}</>}
        </li>)}</ul> : <p>No sign-offs yet.</p>}
      </details>
      {review.canEditRoles && <button className="text-button" disabled={busy} aria-expanded={editing}
        onClick={() => setEditing(!editing)}>Edit required roles</button>}
      <button className="text-button" disabled={busy} onClick={onRefresh}>Check approval</button>
      {!!triageCount && action?.run !== onTriage && <button className="text-button" disabled={busy} onClick={onTriage}>{triageLabel}</button>}
      {nextDemo && action?.run !== onNextCut && <button className="text-button" disabled={busy}
        onClick={onNextCut}>Load demo Cut v{nextDemo}</button>}
      {gate.allowed && action?.run !== onAttach && <button className="text-button" disabled={busy} onClick={onAttach}>Attach approval record</button>}
    </div>
    {editing && <RoleEditor roles={gate.roles} issueKey={review.issueKey} onCancel={() => setEditing(false)} onSave={async (roles) => {
      await onEdit(roles);
      setEditing(false);
    }} />}
  </section>;
}

function RoleEditor({ roles, issueKey, onSave, onCancel }: {
  roles: Review['approval']['roles']; issueKey: string; onSave: (roles: ReviewRole[]) => Promise<void>; onCancel: () => void;
}) {
  const [draft, setDraft] = useState(roles);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try { await onSave(draft); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setSaving(false); }
  }
  return <form className="role-editor" onSubmit={(event) => void save(event)}>
    <p>Assign a Jira reviewer to each required role. Changing a role or its reviewer requires a new sign-off.</p>
    {error && <p role="alert">{error}</p>}
    {draft.map((role, index) => <RoleField key={role.id} issueKey={issueKey} role={role} disabled={saving}
      onChange={(value) => setDraft((current) => current.map((item) => item.id === role.id ? value : item))}
      remove={draft.length > 1 ? () => setDraft((current) => current.filter(({ id }) => id !== role.id)) : undefined}
      index={index} />)}
    <div className="action-row">
      <button type="button" className="button" disabled={saving || draft.length >= 12}
        onClick={() => setDraft([...draft, { id: crypto.randomUUID(), name: '', signed: false }])}>Add role</button>
      <button className="button primary" disabled={saving || draft.some((role) => !role.accountId && role.id !== 'review')}>Save roles</button>
      <button type="button" className="text-button" disabled={saving} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

function RoleField({ issueKey, role, disabled, onChange, remove, index }: {
  issueKey: string; role: Review['approval']['roles'][number]; disabled: boolean;
  onChange: (role: Review['approval']['roles'][number]) => void; remove?: () => void; index: number;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Awaited<ReturnType<typeof api.findReviewers>>>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  async function search() {
    setLoading(true); setError('');
    try { setResults(await api.findReviewers(issueKey, query.trim())); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setLoading(false); }
  }
  return <fieldset><legend>Role {index + 1}</legend>
    <label>Role name <input required maxLength={80} disabled={disabled} value={role.name}
      onChange={(event) => onChange({ ...role, name: event.target.value })} /></label>
    <p>{role.assignee ?? (role.id === 'review' ? 'Review owner' : 'Choose a reviewer')}</p>
    <label>Find Jira reviewer <input disabled={disabled} value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); if (query.trim().length >= 2) void search(); } }} /></label>
    <button type="button" className="button" disabled={disabled || loading || query.trim().length < 2} onClick={() => void search()}>Search</button>
    {remove && <button type="button" className="text-button" disabled={disabled} onClick={remove}>Remove role</button>}
    {error && <p role="alert">{error}</p>}
    {results && (!results.length ? <p>No matching reviewers.</p> : <ul>{results.map((result) => <li key={result.accountId}>
      <button type="button" className="text-button" onClick={() => {
        onChange({ ...role, accountId: result.accountId, assignee: result.displayName }); setResults(undefined); setQuery('');
      }}>{result.displayName}</button>
    </li>)}</ul>)}
  </fieldset>;
}
