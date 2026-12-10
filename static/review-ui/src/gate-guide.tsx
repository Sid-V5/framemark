import { useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { api } from './api';
import type { GateSetup } from './api';

export function GateGuide({ projectKey, issueKey }: { projectKey?: string; issueKey?: string }) {
  const [setup, setSetup] = useState<GateSetup>();
  const [pending, setPending] = useState(false);
  const [selected, setSelected] = useState('');

  async function check() {
    setPending(true);
    try {
      const next = await api.gateSetup(projectKey, issueKey);
      setSetup(next);
      setSelected(next.transitions.length === 1 ? next.transitions[0]!.id : '');
    } catch {
      setSetup({ state: 'retry', transitions: [] });
      setSelected('');
    } finally { setPending(false); }
  }

  const transition = setup?.transitions.find(({ id }) => id === selected);

  return <details className="gate-guide" onToggle={(event) => {
    if (event.currentTarget.open && !setup && !pending) void check();
  }}>
    <summary><ClipboardCheck size={19} aria-hidden="true" /><span>Set up approval gate</span></summary>
    <div className="gate-content">
      <p>The validator checks the latest registered cut, FrameMark P0 status and each required sign-off when someone runs the selected transition.</p>
      <div className="gate-status" role="status">
        {pending ? 'Looking up Jira transitions…'
          : setup?.state === 'retry' ? 'Jira couldn’t list transitions. Try again in a moment or follow the steps below.'
          : 'Check the validator in Jira’s workflow editor. FrameMark can list transitions from a review’s current status.'}
      </div>
      {!!setup?.transitions.length && <label className="gate-transition">
        {setup.sampleIssue ? 'Transitions on ' + setup.sampleIssue : 'Workflow transition'}
        <select value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">Choose the approval transition</option>
          {setup.transitions.map(({ id, name, destination }) =>
            <option key={id} value={id}>{destination ? name + ' → ' + destination : name}</option>)}
        </select>
      </label>}
      {setup && !pending && !setup.transitions.length && !issueKey && <p>Load the launch demo, then check again to look up its transitions.</p>}
      <ol>
          <li>In a company-managed project, open <strong>Project settings → Workflows</strong>. Use the <strong>new workflow editor</strong> to edit a dedicated workflow for video reviews.</li>
          <li>Select {transition ? <strong>{transition.name}</strong> : <>the transition that releases the review. Read its exact name on the workflow arrow. For the demo, add a transition if the project has no approval step</>}.
            {transition?.destination && <> It moves the work item to <strong>{transition.destination}</strong>.</>}
          </li>
          <li>Check <strong>Validate details</strong> for <strong>FrameMark approval gate</strong>. If it’s missing, choose <strong>Add rule → Validate details</strong> and select it.</li>
          <li>Publish the workflow and confirm the validator on that exact transition. Try it on a work item without a cut. Jira should say <strong>Register a cut in FrameMark before approving.</strong> Then try it on a review with an open P0. Jira should name the blocker.</li>
      </ol>
      <button className="button" type="button" disabled={pending || !projectKey} onClick={() => void check()}>
        Look up transitions again
      </button>
    </div>
  </details>;
}
