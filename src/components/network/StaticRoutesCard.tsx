import { useEffect, useMemo, useState } from 'react';
import { Route, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { isValidIpv4 } from '../../lib/freshtomato-client';
import { ROUTE_INTERFACES, type StaticRoute } from '../../lib/static-routes';
import { useAction } from '../../hooks/useRouter';
import { routerService } from '../../services/routerService';
import { Button } from '../common/Button';
import { Callout, Card, CardHead, Row } from '../common/Card';
import { SelectField, TextField } from '../common/Field';
import { LoadingState } from '../common/States';

const EMPTY_ROUTE: StaticRoute = {
  destination: '',
  gateway: '',
  netmask: '255.255.255.0',
  metric: '0',
  iface: 'LAN',
  description: '',
};

function validateRoute(r: StaticRoute): Record<string, string> {
  const e: Record<string, string> = {};
  if (!isValidIpv4(r.destination)) e.destination = 'Enter a valid IPv4 address';
  if (!isValidIpv4(r.gateway)) e.gateway = 'Enter a valid gateway address';
  if (!isValidIpv4(r.netmask)) e.netmask = 'Enter a valid subnet mask';
  if (!/^\d+$/.test(r.metric) || Number(r.metric) > 4294967295) e.metric = 'Enter a whole number from 0 to 4294967295';
  if (r.description.length > 50) e.description = 'Keep it to 50 characters';
  if (/[<>]/.test(r.description)) e.description = 'Must not contain < or >';
  return e;
}

/**
 * Advanced only. Lists and edits the router's static routes. Edits stay local until
 * "Apply routes", which replaces the whole table and restarts routing.
 */
export function StaticRoutesCard() {
  const [saved, setSaved] = useState<StaticRoute[] | null | undefined>(undefined);
  const [routes, setRoutes] = useState<StaticRoute[]>([]);
  const [editing, setEditing] = useState<{ index: number | null; draft: StaticRoute } | null>(null);
  const [apply, applying] = useAction(async (next: StaticRoute[]) => routerService.saveStaticRoutes(next));

  useEffect(() => {
    void routerService.getStaticRoutes().then((list) => {
      setSaved(list);
      setRoutes(list ?? []);
    });
  }, []);

  const dirty = useMemo(() => JSON.stringify(routes) !== JSON.stringify(saved ?? []), [routes, saved]);
  const errors = useMemo(() => (editing ? validateRoute(editing.draft) : {}), [editing]);

  const commitDraft = () => {
    if (!editing || Object.keys(errors).length) return;
    const next = [...routes];
    if (editing.index === null) next.push(editing.draft);
    else next[editing.index] = editing.draft;
    setRoutes(next);
    setEditing(null);
  };

  const onApply = async () => {
    const ok = await apply(routes);
    if (ok) setSaved(routes);
  };

  const set = (k: keyof StaticRoute) => (e: { target: { value: string } }) =>
    setEditing((cur) => (cur ? { ...cur, draft: { ...cur.draft, [k]: e.target.value } } : cur));

  return (
    <Card>
      <CardHead
        label="Static routes"
        icon={<Route size={15} />}
        desc="Send traffic for a specific network through a chosen gateway or interface. Wrong routes can cut off access, so apply carefully."
      />

      {saved === undefined ? (
        <LoadingState label="Loading static routes…" />
      ) : saved === null ? (
        <Callout tone="danger" icon={<TriangleAlert size={16} />}>
          Couldn’t read static routes from the router.
        </Callout>
      ) : (
        <>
          {routes.length === 0 ? (
            <p className="muted">No static routes.</p>
          ) : (
            <div className="rows">
              {routes.map((r, i) => (
                <Row key={`${i}-${r.destination}-${r.netmask}`} label={r.description || `${r.destination}/${r.netmask}`}>
                  <span className="mono">
                    {r.destination} via {r.gateway} · {r.iface} · metric {r.metric}
                  </span>
                  <span className="flex gap-8">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditing({ index: i, draft: { ...r } })}
                      disabled={applying}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Trash2 size={14} />}
                      aria-label={`Remove route ${r.destination}`}
                      onClick={() => setRoutes(routes.filter((_, j) => j !== i))}
                      disabled={applying}
                    />
                  </span>
                </Row>
              ))}
            </div>
          )}

          {editing ? (
            <div className="stack mt-16">
              <TextField label="Destination network" value={editing.draft.destination} onChange={set('destination')} error={errors.destination} placeholder="10.10.0.0" />
              <TextField label="Gateway" value={editing.draft.gateway} onChange={set('gateway')} error={errors.gateway} placeholder="192.168.1.254" />
              <TextField label="Subnet mask" value={editing.draft.netmask} onChange={set('netmask')} error={errors.netmask} />
              <TextField label="Metric" value={editing.draft.metric} onChange={set('metric')} error={errors.metric} hint="Lower metric wins when two routes match." />
              <SelectField
                label="Interface"
                value={editing.draft.iface}
                onChange={set('iface')}
                options={ROUTE_INTERFACES.map((v) => ({ value: v, label: v }))}
              />
              <TextField label="Description" value={editing.draft.description} onChange={set('description')} error={errors.description} />
              <div className="flex gap-8">
                <Button variant="primary" onClick={commitDraft} disabled={Object.keys(errors).length > 0}>
                  {editing.index === null ? 'Add route' : 'Update route'}
                </Button>
                <Button variant="ghost" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button className="mt-16" icon={<Plus size={14} />} onClick={() => setEditing({ index: null, draft: { ...EMPTY_ROUTE } })} disabled={applying}>
              Add route
            </Button>
          )}

          {dirty && (
            <div className="flex gap-8 mt-16">
              <Button variant="primary" onClick={onApply} loading={applying} loadingText="Applying…" disabled={editing !== null}>
                Apply routes
              </Button>
              <Button variant="ghost" onClick={() => setRoutes(saved)} disabled={applying}>
                Discard changes
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
