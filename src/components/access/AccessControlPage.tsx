import { useState } from 'react';
import { Info, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import type { AccessRule } from '../../lib/freshtomato-client';
import { useAccessRules } from '../../hooks/useAccessRules';
import { useDevices } from '../../hooks/useDevices';
import { Button } from '../common/Button';
import { Callout, PageHeader } from '../common/Card';
import { EmptyState, ErrorState, LoadingState } from '../common/States';
import { AccessRuleCard } from './AccessRuleCard';
import { AccessRuleEditor } from './AccessRuleEditor';

export function AccessControlPage() {
  const { rules, state, refresh } = useAccessRules();
  const { devices } = useDevices();
  const [editing, setEditing] = useState<AccessRule | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  const openEditor = (rule: AccessRule | null) => {
    setEditing(rule);
    setEditorOpen(true);
  };

  return (
    <div className="page stack">
      <PageHeader
        title="Access Control"
        desc="Control when devices can access the internet."
        actions={
          <>
            <Button icon={<RefreshCw size={16} className={state === 'loading' ? 'spin' : undefined} />} onClick={() => void refresh()} disabled={state === 'loading'}>
              Refresh
            </Button>
            <Button variant="primary" icon={<Plus size={16} />} onClick={() => openEditor(null)}>
              Add rule
            </Button>
          </>
        }
      />

      {state === 'error' && rules.length === 0 ? (
        <ErrorState title="Couldn’t load access rules" onRetry={() => void refresh()} />
      ) : state !== 'ready' && rules.length === 0 ? (
        <LoadingState label="Loading access rules…" />
      ) : rules.length === 0 ? (
        <EmptyState icon={<ShieldCheck size={22} />} title="No access rules" action={<Button variant="primary" icon={<Plus size={16} />} onClick={() => openEditor(null)}>Add rule</Button>}>
          Create a rule to block internet access for a device, always or on a schedule.
        </EmptyState>
      ) : (
        <div className="grid grid-2">
          {rules.map((r) => (
            <AccessRuleCard key={r.slot} rule={r} devices={devices} onEdit={() => openEditor(r)} />
          ))}
        </div>
      )}

      <Callout tone="info" icon={<Info size={16} />}>
        Rules only block internet access. Devices can still reach printers, file shares and other devices on your network.
      </Callout>

      <AccessRuleEditor open={editorOpen} rule={editing} devices={devices} onClose={() => setEditorOpen(false)} />
    </div>
  );
}
