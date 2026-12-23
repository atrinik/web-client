import { useSignal } from '@preact/signals';
import { useRef } from 'preact/hooks';
import { days, loadChangelog, type Changelog } from '../net/changelog.ts';

/** The version of this page, which the build wrote into it. */
const VERSION = document.querySelector<HTMLMetaElement>('meta[name=version]')?.content ?? 'unknown';
const DATE = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

/** The version, which unfolds into what changed. */
export function News() {
  const log = useSignal<Changelog | undefined>(undefined);
  const problem = useSignal(false);
  const loading = useRef(false);
  const load = async () => {
    if (loading.current) return;
    loading.current = true;
    problem.value = false;
    try {
      log.value = await loadChangelog();
    } catch {
      problem.value = true;
    }
    loading.current = false;
  };
  return (
    <details class="news" onToggle={(event) => { if (event.currentTarget.open && !log.value) void load(); }}>
      <summary>Version {VERSION} <span class="link">What’s new</span></summary>
      {problem.value ? <p class="error" role="alert">The list of changes could not be loaded.</p> : !log.value && <p class="quiet" role="status">Loading…</p>}
      {log.value && log.value.version !== VERSION && <p>The site has version {log.value.version} by now. You get it when you reload.</p>}
      {log.value && days(log.value.changes).map(({ date, releases, parts }) => (
        <section key={date}>
          <h3>{DATE.format(new Date(date))}</h3>
          {releases.length > 0 && <small class="quiet">{releases.length === 1 ? `Version ${releases[0]}` : `Versions ${releases.at(-1)} to ${releases[0]}`}</small>}
          {parts.map(({ title, texts }) => <div key={title}><h4>{title}</h4><ul>{texts.map((text, at) => <li key={at}>{text}</li>)}</ul></div>)}
        </section>
      ))}
      <p class="quiet"><a href="https://github.com/atrinik/web-client/releases" target="_blank" rel="noreferrer">Every release, with all details</a></p>
    </details>
  );
}
