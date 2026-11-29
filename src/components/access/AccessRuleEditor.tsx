import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { AccessRule } from '../../lib/freshtomato-client';
import type { ClientDevice } from '../../services/types';
import { DAY_LETTERS, isAlwaysRule, minutesToTime, prettifyRuleName, ruleTargets, timeToMinutes } from '../../services/format';
import { useAccessRules } from '../../hooks/useAccessRules';
import { Button } from '../common/Button';
import { DeviceIcon } from '../common/DeviceIcon';
import { Segmented, TextField } from '../common/Field';
import { Drawer } from '../common/Overlay';
import { Toggle } from '../common/Toggle';

interface Props {
  open: boolean;
  rule: AccessRule | null;
  devices: ClientDevice[];
  onClose: () => void;
}

export function AccessRuleEditor({ open, rule, devices, onClose }: Props) {
  const { save, freeSlot } = useAccessRules();
  const [name, setName] = useState('');
  const [targets, setTargets] = useState<string[]>([]);
  const [schedule, setSchedule] = useState<'always' | 'custom'>('always');
  const [start, setStart] = useState('21:00');
  const [end, setEnd] = useState('07:00');
  const [allDay, setAllDay] = useState(false);
  const [days, setDays] = useState(127);
  const [enabled, setEnabled] = useState(true);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (rule) {
      setName(prettifyRuleName(rule.description, rule.slot));
      setTargets(ruleTargets(rule).map((t) => t.toUpperCase()));
      setSchedule(isAlwaysRule(rule) ? 'always' : 'custom');
      setAllDay(rule.startMinutes < 0);
      setStart(rule.startMinutes >= 0 ? minutesToTime(rule.startMinutes) : '21:00');
      setEnd(rule.endMinutes >= 0 ? minutesToTime(rule.endMinutes) : '07:00');
      setDays(rule.daysMask & 127);
      setEnabled(rule.enabled);
    } else {
      setName('');
      setTargets([]);
      setSchedule('always');
      setAllDay(false);
      setStart('21:00');
      setEnd('07:00');
      setDays(127);
      setEnabled(true);
    }
    setQuery('');
  }, [open, rule]);

  const list = useMemo(() => {
    const q = query.toLowerCase();
    const known = devices.filter((d) => !q || d.name.toLowerCase().includes(q) || d.mac.toLowerCase().includes(q));
    // Include targets that are not in the device list (e.g. offline or IP targets)
    const extra = targets.filter((t) => !devices.some((d) => d.mac === t));
    return { known, extra };
  }, [devices, query, targets]);

  if (!open) return null;

  const slot = rule?.slot ?? freeSlot();
  const valid = name.trim().length > 0 && targets.length > 0 && slot !== null && (schedule === 'always' || days > 0);
  const toggleTarget = (mac: string) => setTargets((t) => (t.includes(mac) ? t.filter((x) => x !== mac) : [...t, mac]));

  const submit = async () => {
    if (slot === null) return;
    setSaving(true);
    const ok = await save(
      {
        slot,
        enabled,
        startMinutes: schedule === 'always' || allDay ? -1 : timeToMinutes(start),
        endMinutes: schedule === 'always' || allDay ? -1 : timeToMinutes(end),
        daysMask: schedule === 'always' ? 127 : days,
        targets,
        description: name.trim().replace(/\s+/g, '_'),
      },
      rule ?? undefined
    );
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={rule ? 'Edit rule' : 'New rule'}
      description="Block internet access for selected devices."
      footerBetween
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} loading={saving} loadingText="Saving…" onClick={submit}>
            {rule ? 'Save' : 'Create rule'}
          </Button>
        </>
      }
    >
      {slot === null && <div className="callout callout--danger">All rule slots are in use. Delete a rule first.</div>}
      <TextField label="Rule name" value={name} onChange={(e) => setName(e.target.value)} maxLength={28} placeholder="e.g. Bedtime" data-autofocus />

      <div className="field">
        <span className="field-label">Devices</span>
        <div className="search">
          <Search size={16} aria-hidden />
          <input className="input" placeholder="Filter devices…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter devices" />
        </div>
        <div className="card card--flush" style={{ maxHeight: 260, overflowY: 'auto', background: 'var(--bg)' }} role="group" aria-label="Select devices">
          {list.known.map((d) => (
            <label key={d.mac} className="list-item" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={targets.includes(d.mac)} onChange={() => toggleTarget(d.mac)} style={{ width: 18, height: 18, accentColor: 'var(--primary)' }} />
              <DeviceIcon type={d.type} />
              <span className="list-item-main">
                <span className="truncate" style={{ display: 'block', fontWeight: 550 }}>
                  {d.name}
                </span>
                <span className="faint mono" style={{ fontSize: 12 }}>
                  {d.mac}
                </span>
              </span>
            </label>
          ))}
          {list.extra.map((t) => (
            <label key={t} className="list-item" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked onChange={() => toggleTarget(t)} style={{ width: 18, height: 18, accentColor: 'var(--primary)' }} />
              <span className="list-item-main mono">{t}</span>
            </label>
          ))}
        </div>
        <span className="field-hint">{targets.length} selected</span>
      </div>

      <div className="field">
        <span className="field-label">Schedule</span>
        <Segmented
          label="Schedule"
          value={schedule}
          onChange={setSchedule}
          options={[
            { value: 'always', label: 'Always' },
            { value: 'custom', label: 'Custom schedule' },
          ]}
        />
      </div>

      {schedule === 'custom' && (
        <>
          <div className="field">
            <span className="field-label">Days</span>
            <div className="day-chips" role="group" aria-label="Days">
              {DAY_LETTERS.map((d, i) => (
                <button key={d} type="button" className="chip" aria-pressed={Boolean(days & (1 << i))} onClick={() => setDays((m) => m ^ (1 << i))}>
                  {d}
                </button>
              ))}
            </div>
          </div>
          <div className="rows">
            <div className="row">
              <span>All day</span>
              <Toggle label="All day" checked={allDay} onChange={setAllDay} />
            </div>
          </div>
          {!allDay && (
            <div className="form-grid">
              <TextField label="Block from" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
              <TextField label="Until" type="time" value={end} onChange={(e) => setEnd(e.target.value)} hint={timeToMinutes(end) <= timeToMinutes(start) ? 'Ends the next morning' : undefined} />
            </div>
          )}
        </>
      )}

      <div className="rows">
        <div className="row">
          <div className="row-label">
            <span>Rule active</span>
            <span className="row-hint">Disabled rules are kept but not enforced.</span>
          </div>
          <Toggle label="Rule active" checked={enabled} onChange={setEnabled} />
        </div>
      </div>
    </Drawer>
  );
}
