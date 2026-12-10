import { Component, lazy, Suspense, useEffect, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, Clapperboard, Film, Play, Plus } from 'lucide-react';
import { api, demoMedia, standalone } from './api';
import type { Context, Review, ReviewAsset } from './api';
import type { Preflight } from '../../../src/preflight';
import { Empty, errorMessage, Header, ReviewSkeleton } from './ui';
import { GateGuide } from './gate-guide';
import './styles.css';

const loadReviewModule = () => import('./review');
const ReviewLoader = lazy(async () => ({ default: (await loadReviewModule()).ReviewLoader }));
type Page = 'project' | 'issue';
type Route = { page: Page; issueKey?: string };

class ReviewBoundary extends Component<PropsWithChildren, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="review-page"><Empty title="Couldn’t open the review">
      <p role="alert">Reload FrameMark to try again.</p>
      <button className="button" onClick={() => window.location.reload()}>Reload FrameMark</button>
    </Empty></main>;
  }
}

function Project({ open, projectKey }: { open: (asset: ReviewAsset) => void; projectKey?: string }) {
  const [assets, setAssets] = useState<ReviewAsset[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [setup, setSetup] = useState<Preflight>();
  const [checkingSetup, setCheckingSetup] = useState(false);
  const [setupError, setSetupError] = useState('');
  const [rovo, setRovo] = useState<boolean>();

  async function checkSetup(key?: string) {
    setCheckingSetup(true); setSetupError('');
    try { const next = await api.preflight(key); setSetup(next); return next; }
    catch (failure) { setSetupError(errorMessage(failure)); }
    finally { setCheckingSetup(false); }
  }

  async function load() {
    setError('');
    try {
      void checkSetup(projectKey);
      void api.rovoAvailable().then(setRovo);
      setAssets(await api.listReviews(projectKey));
    } catch (failure) { setError(errorMessage(failure)); }
  }
  useEffect(() => { void load(); }, []);

  async function seedDemo() {
    setPending(true);
    setError('');
    try {
      const checked = setup ?? await checkSetup(projectKey);
      if (!checked) throw new Error('FrameMark could not check this project. Retry the setup check before loading the demo.');
      const blocked = checked.checks.find((check) => check.blocksDemo);
      if (blocked) throw new Error(blocked.fix);
      const asset = await api.loadDemo(projectKey);
      setAssets((items) => [...(items ?? []).filter((item) => item.id !== asset.id), asset]);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setPending(false); }
  }

  return <main className="project-page">
    <div className="project-heading">
      <div className="eyebrow"><Film size={15} /> Project reviews</div>
      <h1>Video reviews</h1>
      <p>Open a review, or load the sample launch video to try FrameMark.</p>
    </div>
    {error && <div className="notice error" role="alert">{error} {!assets && <button className="button" onClick={() => void load()}>Reload reviews</button>}</div>}
    <details className="gate-guide project-preflight" open={setup?.checks.some((item) => item.fix) || !!setupError || undefined}>
      <summary>Project setup check <span>{checkingSetup ? 'Checking…' : setupError ? 'Could not check' :
        setup?.checks.some((item) => item.fix) ? 'Needs attention' : setup ? 'Ready' : ''}</span></summary>
      <div className="gate-content">
        {setupError && <p role="alert">{setupError}</p>}
        <ul>{setup?.checks.map((item) => <li key={item.label}><strong>{item.label}</strong>
          <span>{item.fix ?? 'Ready'}</span></li>)}</ul>
        {rovo === false && <p>Cut Director is unavailable here. Cut triage and conflict decisions work inside FrameMark.</p>}
        {rovo === true && <p>Cut Director uses a linked Confluence guideline when the reviewer can open it.</p>}
        <button className="button" disabled={checkingSetup || pending} onClick={() => void checkSetup(projectKey)}>Run setup check again</button>
      </div>
    </details>
    {projectKey && setup?.workflowSupported !== false && <GateGuide projectKey={projectKey} issueKey={assets?.find((asset) =>
      asset.versions.some((cut) => cut.ref === 'coverline-desk-v1'))?.issueKey ?? assets?.[0]?.issueKey} />}
    {!assets && !error && <div className="project-skeleton" role="status"><span className="sr-only">Loading project reviews</span></div>}
    {pending && <span className="sr-only" role="status">Creating the demo review</span>}
    {assets?.length === 0 && <section className="launch-card">
      <div className="launch-visual"><img src={demoMedia('coverline-desk-v1.png')} alt="Coverline Desk launch video" />
        <span className="launch-duration"><Play size={13} /> 00:30</span>
      </div>
      <div className="launch-copy">
        <div className="eyebrow"><Clapperboard size={15} /> Sample review</div>
        <h2>Coverline Desk launch</h2>
        <p>Follow three cuts of a launch video from a wrong price to Jira approval.</p>
        <button className="button primary" disabled={pending} aria-busy={pending} onClick={() => void seedDemo()}>Load launch demo</button>
      </div>
    </section>}
    {!!assets?.length && <section className="asset-grid" aria-label="Project reviews">
      {assets.map((asset) => {
        const bundled = asset.versions.find((version) => version.sourceKind === 'bundled');
        return <article className="asset-card" key={asset.id}>
          {bundled ? <img src={demoMedia(bundled.ref + '.png')} alt="" /> : <Empty title="Video review"><p>{asset.issueKey}</p></Empty>}
          <div className="asset-copy"><div className="eyebrow">{asset.issueKey} <span>·</span> {asset.versions.length} {asset.versions.length === 1 ? 'cut' : 'cuts'}</div>
            <h2>{asset.title}</h2>
            <button className="button primary" onClick={() => open(asset)}>Open review <ArrowRight size={16} /></button>
          </div>
        </article>;
      })}
      {assets.every((asset) => asset.versions.every((version) => version.ref !== 'coverline-desk-v1')) &&
        <button className="button" disabled={pending} onClick={() => void seedDemo()}><Plus size={16} /> Load launch demo</button>}
    </section>}
  </main>;
}

function readRoute(entry: Page, issueKey?: string): Route {
  if (!standalone) return { page: entry, issueKey };
  return { page: location.pathname.endsWith('issue-panel.html') ? 'issue' : 'project',
    issueKey: new URLSearchParams(location.search).get('issue') ?? undefined };
}

function App({ entry, context, review }: { entry: Page; context: Context; review?: Promise<Review> }) {
  const [route, setRoute] = useState(() => readRoute(entry, context.issueKey));
  const [navigationError, setNavigationError] = useState('');
  useEffect(() => {
    const pop = () => setRoute(readRoute(entry, context.issueKey));
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, [entry, context.issueKey]);
  useEffect(() => {
    document.title = route.page === 'project' ? 'Project reviews · FrameMark' : 'Cut review · FrameMark';
  }, [route.page]);

  function go(next: Route) {
    setNavigationError('');
    if (next.page === route.page && next.issueKey === route.issueKey) return;
    const url = next.page === 'issue' ? `./issue-panel.html?issue=${encodeURIComponent(next.issueKey ?? '')}` : './index.html';
    history.pushState(null, '', url);
    setRoute(next);
    window.scrollTo(0, 0);
  }

  function open(asset: ReviewAsset) {
    if (standalone) go({ page: 'issue', issueKey: asset.issueKey });
    else void api.openIssue(asset).catch((failure) => setNavigationError(errorMessage(failure)));
  }

  const onProject = () => go({ page: 'project' });
  return <>
    <a className="skip-link" href="#main-content">Skip to content</a>
    {(standalone || route.page === 'project') && <Header onProject={onProject} />}
    <div id="main-content" tabIndex={-1}>
      {navigationError && <p className="notice error" role="alert">{navigationError}</p>}
      {route.page === 'project' ? <Project open={open} projectKey={context.projectKey} />
        : <ReviewBoundary key={route.issueKey}>
          <Suspense fallback={<ReviewSkeleton />}>
            <ReviewLoader issueKey={route.issueKey} initial={review} onProject={onProject} />
          </Suspense>
        </ReviewBoundary>}
    </div>
  </>;
}

export function mount(entry: Page) {
  const root = createRoot(document.getElementById('root')!);
  if (standalone) {
    root.render(<App entry={entry} context={{ projectKey: 'VDK' }} />);
    return;
  }
  function open() {
    root.render(<ReviewSkeleton />);
    void api.context().then((context) => {
      const review = context.issueKey ? api.getReview(context.issueKey) : undefined;
      if (review) {
        void review.catch(() => { /* ReviewLoader handles the error and retry. */ });
        void loadReviewModule().catch(() => { /* React.lazy receives this error when rendering the issue route. */ });
      }
      root.render(<App entry={context.issueKey ? 'issue' : 'project'} context={context} review={review} />);
    }).catch((error) => {
      root.render(<Empty title="Couldn’t open FrameMark"><p role="alert">{errorMessage(error)}</p>
        <button className="button" onClick={open}>Reload FrameMark</button>
      </Empty>);
    });
  }
  open();
}
