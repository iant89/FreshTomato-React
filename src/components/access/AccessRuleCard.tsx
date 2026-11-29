import { useState } from 'react';
import { ChevronRight, Pencil, Trash2 } from 'lucide-react';
import type { AccessRule } from '../../lib/freshtomato-client';
import type { ClientDevice } from '../../services/types';
import { describeSchedule, prettifyRuleName, ruleTargets } from '../../services/format';
import { useAction } from '../../hooks/useRouter';
import { useAccessRules } from '../../hooks/useAccessRules';
import { StatusText } from '../common/Badge';
import { Button } from '../common/Button';
import { Card } from '../common/Card';
import { ConfirmDialog } from '../common/ConfirmDialog';

export function AccessRuleCard({ rule, devices, onEdit }: { rule: AccessRule; devices: ClientDevice[]; onEdit: () => void }) {
  const { toggle, remove } = useAccessRules();
  const [runToggle, toggling] = useAction(() => toggle(rule));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const name = prettifyRuleName(rule.description, rule.slot);
  const targets = ruleTargets(rule).map((t) => devices.find((d) => d.mac === t.toUpperCase())?.name ?? t);

  return (
    <Card>
      <div className="card-head card-head--tight">
        <h2 className="card-title">{name}</h2>
        <StatusText tone={rule.enabled ? 'success' : 'neutral'}>{rule.enabled ? 'Active' : 'Disabled'}</StatusText>
      </div>
      <dl className="kv mt-12">
        <dt>Device{targets.length === 1 ? '' : 's'}</dt>
        <dd>{targets.length ? targets.join(', ') : <span className="faint">All devices</span>}</dd>
        <dt>Schedule</dt>
        <dd>{describeSchedule(rule)}</dd>
        <dt>Blocks</dt>
        <dd>Internet access</dd>
      </dl>
      <details className="advanced mt-12">
        <summary>
          <ChevronRight size={16} aria-hidden /> Technical details
        </summary>
        <div className="tech-details">{`rrule${rule.slot}=${rule.raw}`}</div>
      </details>
      <div className="card-foot">
        <Button size="sm" variant="ghost" icon={<Pencil size={15} />} onClick={onEdit}>
          Edit
        </Button>
        <Button size="sm" loading={toggling} loadingText={rule.enabled ? 'Disabling…' : 'Enabling…'} onClick={() => void runToggle()}>
          {rule.enabled ? 'Disable' : 'Enable'}
        </Button>
        <Button size="sm" variant="danger" icon={<Trash2 size={15} />} onClick={() => setConfirmDelete(true)}>
          Delete
        </Button>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete “${name}”?`}
        confirmLabel="Delete"
        busyLabel="Deleting…"
        tone="danger"
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => remove(rule)}
      >
        Devices covered by this rule will regain internet access.
      </ConfirmDialog>
    </Card>
  );
}
