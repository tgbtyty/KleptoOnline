import { Component, type ErrorInfo, type ReactNode } from 'react';
import { translate, useLang } from '../i18n';
import { useSession } from '../net/session';

interface State {
  error: Error | null;
  stack: string;
  copied: boolean;
}

/** Collects everything a playtester needs to report a bug. */
function debugInfo(error: Error | null, stack: string): string {
  const s = useSession.getState();
  return JSON.stringify(
    {
      at: new Date().toISOString(),
      error: error ? { message: error.message, stack: error.stack } : null,
      componentStack: stack,
      userAgent: navigator.userAgent,
      lang: useLang.getState().lang,
      role: s.role,
      conn: s.conn,
      room: s.room,
      lobby: s.lobby,
      view: s.view,
    },
    null,
    2,
  );
}

/**
 * Catches render errors in the game screen and shows a friendly message with
 * a "copy debug info" button instead of a blank page.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, stack: '', copied: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Klepto Kitties crashed:', error, info.componentStack);
    this.setState({ stack: info.componentStack ?? '' });
  }

  private copy = async () => {
    const text = debugInfo(this.state.error, this.state.stack);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // clipboard blocked (http, permissions): fall back to a download
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = `klepto-debug-${Date.now()}.json`;
      a.click();
    }
    this.setState({ copied: true });
  };

  render() {
    if (!this.state.error) return this.props.children;
    const lang = useLang.getState().lang;
    const t = (k: string) => translate(lang, k);
    return (
      <div className="crash">
        <div className="panel crash-panel">
          <h2>🙀 {t('crash.title')}</h2>
          <p>{t('crash.body')}</p>
          <pre className="crash-msg">{this.state.error.message}</pre>
          <div className="row">
            <button className="primary" onClick={this.copy}>
              📋 {this.state.copied ? t('crash.copied') : t('crash.copy')}
            </button>
            <button onClick={() => this.setState({ error: null, stack: '', copied: false })}>🔄 {t('crash.retry')}</button>
            <button onClick={() => location.reload()}>{t('crash.reload')}</button>
            <button
              onClick={() => {
                this.setState({ error: null, stack: '', copied: false });
                useSession.getState().leave();
              }}
            >
              {t('crash.leave')}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
