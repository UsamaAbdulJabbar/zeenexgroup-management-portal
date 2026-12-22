import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { Skeleton } from '@/components/ui/card';
import { Field, Select } from '@/components/ui/form';
import { PageHeader } from '@/components/common/PageHeader';
import { useEntities } from '@/modules/business-entities/hooks';
import AudienceTab from './AudienceTab';
import CampaignsTab from './CampaignsTab';
import SenderTab from './SenderTab';
import TemplatesTab from './TemplatesTab';

const TABS = [['campaigns', 'Campaigns'], ['templates', 'Templates'], ['audience', 'Audience'], ['sender', 'Sender mailbox']] as const;
export default function EmailMarketingPage() {
  const ents = useEntities(); const [sp, setSp] = useSearchParams(); const tab = (sp.get('tab') ?? 'campaigns') as (typeof TABS)[number][0];
  const [entityId, setEntityId] = React.useState(''); React.useEffect(() => { if (!entityId && ents.data?.length) setEntityId(ents.data[0].id); }, [ents.data, entityId]);
  const entity = ents.data?.find((e) => e.id === entityId);
  return (
    <div className="space-y-5">
      <PageHeader title="Email Marketing" description="Send designed emails to each business's customers from the business's own email address." />
      <div className="flex flex-wrap items-end gap-4">
        <Field label="Business" htmlFor="em-b"><Select id="em-b" className="w-60" value={entityId} onChange={(e) => setEntityId(e.target.value)}>{(ents.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></Field>
        <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-border">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setSp({ tab: k })} className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${tab === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground'}`}>{l}</button>)}</div>
      </div>
      {!entity ? <Skeleton className="h-48" /> : (
        <div key={entity.id}>
          {tab === 'campaigns' && <CampaignsTab entityId={entity.id} entityName={entity.name} />}
          {tab === 'templates' && <TemplatesTab entityId={entity.id} entityName={entity.name} />}
          {tab === 'audience' && <AudienceTab entityId={entity.id} />}
          {tab === 'sender' && <SenderTab entityId={entity.id} entityName={entity.name} />}
        </div>)}
    </div>
  );
}
