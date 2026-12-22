import { Component } from 'react'
import type { ReactNode } from 'react'
import { ArrowUpRight, RotateCcw } from 'lucide-react'
import { issues } from '../../shared/site'
import { version } from '../../shared/version'

/** Replaces a page that failed while rendering with a way to reload it and to report the failure. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failure?: string }> {
  state: { failure?: string } = {}

  static getDerivedStateFromError(error: unknown) {
    return { failure: String(error) }
  }

  render() {
    if (this.state.failure === undefined) return this.props.children
    return (
      <main className="startup" role="alert">
        <h1>Something went wrong</h1>
        <p>Reload the page to continue. Your courses and plans are saved in this browser.</p>
        <div className="startup-actions">
          <button className="primary" onClick={() => location.reload()}>
            <RotateCcw /> Reload
          </button>
          <a className="secondary" href={issues} target="_blank" rel="noreferrer">
            Report a problem <ArrowUpRight />
          </a>
        </div>
        <p className="failure-details">
          Include this in a report: <code>{'version ' + version + ' · ' + this.state.failure}</code>
        </p>
      </main>
    )
  }
}
