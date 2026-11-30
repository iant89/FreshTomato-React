import { useEffect, useMemo, useRef, useState } from 'react';
import type { LiveValues, SimConfig } from '../../simulator/shared/types';
import * as api from './api';
import { CaptureSection } from './capture';
import {
  ClientsSection,
  LanSection,
  LiveSection,
  NeighborsSection,
  QuirksSection,
  RadiosSection,
  RulesSection,
  SystemSection,
  WanSection,
} from './sections';

const SECTIONS = [
  { id: 'live', label: 'Live values' },
  { id: 'system', label: 'System' },
  { id: 'wan', label: 'Internet (WAN)' },
  { id: 'lan', label: 'LAN & DHCP' },
  { id: 'radios', label: 'Wi-Fi radios' },
  { id: 'neighbors', label: 'Neighbourhood' },
  { id: 'clients', label: 'LAN clients' },
  { id: 'rules', label: 'Access rules' },
  { id: 'quirks', label: 'Quirks & ports' },
  { id: 'capture', label: 'Capture' },
];

export function App() {
  const [config, setConfig] = useState<SimConfig | null>(null);
  const [live, setLive] = useState<LiveValues | null>(null);
  const [section, setSection] = useState('live');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [presets, setPresets] = useState<{ id: string; label: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<number | null>(null);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  const reload = async () => {
    try {
      setConfig(await api.getConfig());
      setDirty(false);
      setError(null);
    } catch (e) {
      setError(`Can't reach the simulator: ${(e as Error).message}`);
    }
  };

  useEffect(() => {
    void reload();
    void api.getPresets().then(setPresets).catch(() => undefined);
  }, []);

  useEffect(() => {
    const t = setInterval(() => {
      void api.getLive().then(setLive).catch(() => undefined);
    }, 1500);
    return () => clearInterval(t);
  }, []);

  const update = useMemo(
    () => (fn: (draft: SimConfig) => void) => {
      setConfig((c) => {
        if (!c) return c;
        const draft = structuredClone(c);
        fn(draft);
        return draft;
      });
      setDirty(true);
    },
    []
  );

  const save = async () => {
    if (!config) return;
    setSaving(true);
    try {
      await api.saveConfig(config);
      setDirty(false);
      setLastSaved(Date.now());
      setError(null);
    } catch (e) {
      setError(`Save failed: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const loadPreset = async (id: string) => {
    try {
      await api.loadPreset(id);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!config) {
    return (
      <div className="main" style={{ paddingTop: 80 }}>
        <h2>FreshTomato Simulator</h2>
        <p className="hint">{error ?? 'Loading configuration…'}</p>
      </div>
    );
  }

  const props = { config, update, live };
  const body = {
    live: <LiveSection live={live} />,
    system: <SystemSection {...props} />,
    wan: <WanSection {...props} />,
    lan: <LanSection {...props} />,
    radios: <RadiosSection {...props} />,
    neighbors: <NeighborsSection {...props} />,
    clients: <ClientsSection {...props} />,
    rules: <RulesSection {...props} />,
    quirks: <QuirksSection {...props} />,
    capture: <CaptureSection onImported={reload} />,
  }[section];

  return (
    <div className="app">
      <aside className="sidebar">
        <h1>FreshTomato Simulator</h1>
        <div className="tag">configuration console</div>
        <nav>
          {SECTIONS.map((s) => (
            <button key={s.id} className={`nav ${section === s.id ? 'active' : ''}`} onClick={() => setSection(s.id)}>
              {s.label}
            </button>
          ))}
        </nav>
        <div className="status">
          <div>
            <span className={`pill ${live ? 'ok' : 'bad'}`}>{live ? 'simulator online' : 'offline'}</span>
          </div>
          <div style={{ marginTop: 8 }}>
            WAN: <b>{live?.wan.up ? 'up' : 'down'}</b>
          </div>
          <div>
            Clients online:{' '}
            <b>
              {live ? `${live.clients.filter((c) => c.online).length}/${live.clients.length}` : '—'}
            </b>
          </div>
          {lastSaved && <div style={{ marginTop: 6 }}>Saved {new Date(lastSaved).toLocaleTimeString()}</div>}
        </div>
      </aside>

      <main className="main">
        <div className="topbar">
          <h2>{SECTIONS.find((s) => s.id === section)?.label}</h2>
          {dirty && <span className="dirty-dot" title="Unsaved changes" />}
          <select
            value=""
            onChange={(e) => void (e.target.value && loadPreset(e.target.value))}
            style={{ maxWidth: 200 }}
            aria-label="Load preset"
          >
            <option value="">Load preset…</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <button
            onClick={() => void api.rebootSim()}
            title="The router will be unreachable for a few seconds"
          >
            Reboot router
          </button>
          <button
            className="danger"
            onClick={() => {
              if (confirm('Reset everything to defaults?')) void api.resetSim().then(reload);
            }}
          >
            Reset
          </button>
          <button className="primary" disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? 'Saving…' : dirty ? 'Save to simulator' : 'Saved'}
          </button>
        </div>

        {error && (
          <div className="card" style={{ borderColor: 'var(--danger)' }}>
            <div className="card-body" style={{ color: 'var(--danger)' }}>{error}</div>
          </div>
        )}

        {body}
      </main>
    </div>
  );
}
