import { useEffect } from 'react';
import { useSession, startNetworking } from './net/session';
import { Home } from './ui/Home';
import { LobbyRoom } from './ui/LobbyRoom';
import { GameScreen } from './ui/game/GameScreen';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { Toast } from './ui/common';
import { useLang, useT } from './i18n';

export default function App() {
  const { role, lobby, view, rejoining, cancelRejoin } = useSession();
  const lang = useLang((s) => s.lang);
  useEffect(() => startNetworking(), []);
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);

  let screen;
  if (!role && rejoining) screen = <Rejoining code={rejoining} onCancel={cancelRejoin} />;
  else if (!role) screen = <Home />;
  else if (lobby?.started && view)
    screen = (
      <ErrorBoundary>
        <GameScreen />
      </ErrorBoundary>
    );
  else screen = <LobbyRoom />;
  return (
    <>
      {screen}
      <Toast />
    </>
  );
}

function Rejoining({ code, onCancel }: { code: string; onCancel: () => void }) {
  const { t } = useT();
  return (
    <div className="center pad">
      <p className="big-text">
        🐾 {t('ui.rejoining', { code })}
      </p>
      <button onClick={onCancel}>{t('ui.cancel')}</button>
    </div>
  );
}
