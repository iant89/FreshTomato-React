import { useEffect, useState } from 'react';
import { RefreshCw, ScrollText } from 'lucide-react';
import { routerService } from '../../services/routerService';
import { Button } from '../common/Button';
import { Card, CardHead } from '../common/Card';
import { LoadingState } from '../common/States';

export function SystemLogCard() {
  const [log, setLog] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);

  const load = () => {
    setLoading(true);
    void routerService.getSystemLog().then((text) => {
      setLog(text);
      setLoading(false);
    });
  };

  useEffect(load, []);

  return (
    <Card>
      <CardHead
        label="System log"
        icon={<ScrollText size={15} />}
        desc="The latest 200 lines from the router's log. Read-only."
        actions={
          <Button size="sm" icon={<RefreshCw size={15} className={loading ? 'spin' : undefined} />} onClick={load} disabled={loading}>
            Refresh
          </Button>
        }
      />
      {log === undefined ? (
        <LoadingState label="Reading the log…" />
      ) : log === null ? (
        <p className="muted">Couldn’t read the log from the router.</p>
      ) : (
        <pre className="mono" style={{ maxHeight: 320, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap', margin: 0 }}>
          {log || 'The log is empty.'}
        </pre>
      )}
    </Card>
  );
}
