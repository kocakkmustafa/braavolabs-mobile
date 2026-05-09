// Main app screens — Command Center, Companies, Workflows, Approvals, More

const COMPANIES = [
  { name: 'Parallel Studio', status: 'active', desc: 'Brand & content engine for SaaS launches', hue: 200 },
  { name: 'Foundry Outbound', status: 'active', desc: 'Cold-email pipelines for B2B fintech', hue: 280 },
  { name: 'Halo Research', status: 'active', desc: 'Weekly market intel & competitor scans', hue: 160 },
  { name: 'Quill & Ledger', status: 'paused', desc: 'Bookkeeping ops for indie founders', hue: 40 },
  { name: 'North Drift Realty', status: 'draft', desc: 'Listing photography + descriptions', hue: 340 },
];

const ACTIVITY = [
  { icon: 'check_circle', color: '#34d399', action: 'Completed', target: 'Weekly digest · Halo Research', ago: '2m' },
  { icon: 'pending', color: '#fbbf24', action: 'Approval needed', target: 'Spend $48 · Foundry Outbound', ago: '8m' },
  { icon: 'play_arrow', color: '#00d1ff', action: 'Started', target: 'Brand voice draft · Parallel Studio', ago: '14m' },
  { icon: 'shield', color: '#f87171', action: 'Risk caught', target: 'Outreach claim flagged · Foundry', ago: '32m' },
  { icon: 'auto_awesome', color: '#c084fc', action: 'Generated', target: '12 listing variants · North Drift', ago: '1h' },
];

const CommandCenter = () => (
  <div className="bv-screen">
    <Header logo title="Command Center" sub="Live · updated 4s ago" live
      trailing={
        <div style={{ width: 40, height: 40, borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Avatar name="Alex Marin" hue={210} style={{ width: 32, height: 32, borderRadius: 9, fontSize: 12 }} />
        </div>
      }
    />
    <div className="bv-scroll" style={{ padding: '0 16px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }} className="bv-stagger">
        <MetricCard icon="workspaces" label="Active companies" value="4" tone="cyan" subtitle="of 5 total" />
        <MetricCard icon="play_circle" label="Running pipelines" value="3" tone="green" live subtitle="2 in queue" />
        <MetricCard icon="verified_user" label="Pending approvals" value="3" tone="amber" subtitle="$112 awaiting" />
        <MetricCard icon="bolt" label="Total runs" value="847" tone="purple" subtitle="98.2% success" />
        <div style={{ gridColumn: '1 / -1' }}>
          <MetricCard icon="payments" label="Spend this month" value="$1,284" tone="cyan" subtitle="$1.51 avg / run" />
        </div>
      </div>

      <GlassCard padding={14} className="bv-pulse-glow" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 12,
        borderColor: 'rgba(251,191,36,0.30)', background: 'rgba(251,191,36,0.06)' }}>
        <div style={{ width: 36, height: 36, borderRadius: 10, background: 'rgba(251,191,36,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Icon name="verified_user" size={20} color="var(--warning)" fill={1} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>3 approvals waiting</div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>$112 pending across 2 companies</div>
        </div>
        <div style={{ background: 'var(--warning)', color: '#0a0d14', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700 }}>3</div>
        <Icon name="chevron_right" size={20} color="var(--warning)" />
      </GlassCard>

      <GlassCard style={{ marginBottom: 16 }}>
        <SectionHead title="Your companies" action="View all" />
        {COMPANIES.slice(0, 4).map((c, i) => <CompanyRow key={c.name} {...c} description={c.desc} isLast={i === 3} />)}
      </GlassCard>

      <GlassCard style={{ marginBottom: 16 }}>
        <SectionHead title="Activity" />
        {ACTIVITY.map((a, i) => <ActivityRow key={i} {...a} isLast={i === ACTIVITY.length - 1} />)}
      </GlassCard>
    </div>
    <TabBar active="home" />
  </div>
);

const CompaniesScreen = () => {
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const list = COMPANIES.filter(c => filter === 'ALL' ? true : c.status.toUpperCase() === filter);
  return (
    <div className="bv-screen">
      <Header title="AI Companies" sub={`${COMPANIES.length} workspaces`} />
      <div style={{ padding: '0 16px 12px' }}>
        <Input icon="search" placeholder="Search companies, agents, runs…" value={search} onChange={setSearch} />
      </div>
      <FilterPills options={['ALL', 'ACTIVE', 'PAUSED', 'DRAFT', 'ARCHIVED']} value={filter} onChange={setFilter} />
      <div className="bv-scroll" style={{ padding: '0 16px' }}>
        <GlassCard className="bv-stagger">
          {list.map((c, i) => <CompanyRow key={c.name} {...c} description={c.desc} isLast={i === list.length - 1} />)}
        </GlassCard>
      </div>
      <TabBar active="companies" />
    </div>
  );
};

const WORKFLOWS = [
  { name: 'Cold-outreach digest', status: 'running', steps: 6 },
  { name: 'Weekly competitor scan', status: 'completed', steps: 4 },
  { name: 'Brand voice generator', status: 'running', steps: 8 },
  { name: 'Listing photo enhancer', status: 'paused', steps: 5 },
  { name: 'Invoice reconciliation', status: 'completed', steps: 7 },
];
const RECENT_RUNS = [
  { id: 'run_8a4f12', ago: '2 min ago', cost: '0.84', status: 'running' },
  { id: 'run_7c91ee', ago: '14 min ago', cost: '12.40', status: 'completed' },
  { id: 'run_6d23bc', ago: '38 min ago', cost: '48.20', status: 'running', riskFlash: true },
  { id: 'run_5b14a9', ago: '1 hr ago', cost: '3.10', status: 'failed' },
  { id: 'run_4f99e1', ago: '2 hr ago', cost: '0.62', status: 'completed' },
];

const WorkflowsScreen = () => (
  <div className="bv-screen">
    <Header title="AI Workflows" sub="2 running · 847 total runs" />
    <div className="bv-scroll" style={{ padding: '0 16px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 16 }}>
        <GlassCard padding={12}>
          <div className="bv-numeric" style={{ fontSize: 22 }}>847</div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.06, marginTop: 2 }}>Runs</div>
        </GlassCard>
        <GlassCard padding={12}>
          <div className="bv-numeric" style={{ fontSize: 22, color: 'var(--success)' }}>98%</div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.06, marginTop: 2 }}>Success</div>
        </GlassCard>
        <GlassCard padding={12}>
          <div className="bv-numeric" style={{ fontSize: 22 }}>$1.2k</div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.06, marginTop: 2 }}>Spend</div>
        </GlassCard>
      </div>

      <SectionHead title="Pipelines" />
      <GlassCard style={{ marginBottom: 16 }}>
        {WORKFLOWS.map((w, i) => <PipelineRow key={w.name} {...w} isLast={i === WORKFLOWS.length - 1} />)}
      </GlassCard>

      <SectionHead title="Recent runs" action="See all" />
      <GlassCard padding={0}>
        {RECENT_RUNS.map((r, i) => <RunRow key={r.id} {...r} isLast={i === RECENT_RUNS.length - 1} />)}
      </GlassCard>
    </div>
    <TabBar active="workflows" />
  </div>
);

const APPROVALS = [
  {
    icon: 'mail', reason: 'Send 24-email outbound burst to fintech CFOs',
    company: 'Foundry Outbound', ago: '8 min',
    cost: '48.00', payload: { recipients: 24, segments: 'fintech_cfo · 50-200hc', spendPerEmail: '$2.00', estReplies: '2-4' },
  },
  {
    icon: 'campaign', reason: 'Publish blog post "AI ops for solo founders"',
    company: 'Parallel Studio', ago: '22 min',
    cost: '12.00', payload: { channel: 'webflow_blog', wordcount: 1840, seoScore: 86, priorReview: 'Maya' },
  },
  {
    icon: 'shopping_cart', reason: 'Purchase Apollo seat upgrade ($52/mo)',
    company: 'Foundry Outbound', ago: '1 hr',
    cost: '52.00', payload: { vendor: 'apollo.io', plan: 'Basic → Pro', billing: 'monthly', cancelAnytime: 'yes' },
  },
];

const ApprovalCard = ({ a }) => (
  <GlassCard style={{ marginBottom: 12, padding: 16 }}>
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
      <div style={{ width: 36, height: 36, borderRadius: 10, background: 'rgba(251,191,36,0.10)', border: '1px solid rgba(251,191,36,0.20)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <Icon name={a.icon} size={18} color="var(--warning)" fill={1} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1.35, marginBottom: 4 }}>{a.reason}</div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{a.company} · {a.ago} ago</div>
      </div>
      <div className="bv-numeric" style={{ fontSize: 22, color: 'var(--warning)' }}>${a.cost}</div>
    </div>
    <div className="bv-subcard" style={{ marginTop: 12 }}>
      {Object.entries(a.payload).map(([k, v]) => (
        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
          <span style={{ color: 'var(--text-muted)' }}>{k}</span>
          <span style={{ color: 'var(--text-secondary)' }}>{v}</span>
        </div>
      ))}
    </div>
    <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
      <DangerButton full icon="close">Reject</DangerButton>
      <GradientButton full icon="check">Approve</GradientButton>
    </div>
  </GlassCard>
);

const ApprovalsScreen = () => {
  const [tab, setTab] = useState('PENDING');
  return (
    <div className="bv-screen">
      <Header title="Approvals" sub="$112 awaiting your call" />
      <SegmentedTabs value={tab} onChange={setTab} options={[
        { value: 'PENDING', label: 'Pending', count: 3 },
        { value: 'APPROVED', label: 'Approved' },
        { value: 'REJECTED', label: 'Rejected' },
      ]} />
      <div className="bv-scroll" style={{ padding: '0 16px' }}>
        {tab === 'PENDING' && <div className="bv-stagger">{APPROVALS.map((a, i) => <ApprovalCard key={i} a={a} />)}</div>}
        {tab === 'APPROVED' && <EmptyState icon="check_circle" title="Caught up" desc="Approved actions roll up here. Nothing today." />}
        {tab === 'REJECTED' && <EmptyState icon="block" title="No rejections" desc="Anything you've blocked appears here for the audit trail." />}
      </div>
      <TabBar active="approvals" />
    </div>
  );
};

const MoreScreen = () => (
  <div className="bv-screen">
    <Header title="More" />
    <div className="bv-scroll" style={{ padding: '0 16px' }}>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.08, fontWeight: 600, padding: '0 4px 8px' }}>Monitor</div>
      <GlassCard padding={0} style={{ marginBottom: 20 }}>
        <MoreRow icon="article" tone="cyan" title="Drafts" sub="6 awaiting publish" />
        <MoreRow icon="shield" tone="red" title="Risk Shield" sub="2 high-severity events" />
        <MoreRow icon="insights" tone="purple" title="Analytics" sub="Spend, agents, tools" isLast />
      </GlassCard>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.08, fontWeight: 600, padding: '0 4px 8px' }}>Account</div>
      <GlassCard padding={0} style={{ marginBottom: 20 }}>
        <MoreRow icon="settings" tone="muted" title="Settings" sub="Workspace, plan, billing" isLast />
      </GlassCard>
    </div>
    <TabBar active="more" />
  </div>
);

const MoreRow = ({ icon, tone, title, sub, isLast }) => {
  const toneBg = { cyan: 'rgba(0,209,255,0.10)', purple: 'rgba(109,17,173,0.18)', amber: 'rgba(251,191,36,0.10)', red: 'rgba(248,113,113,0.10)', muted: 'rgba(255,255,255,0.04)' }[tone];
  const toneCol = { cyan: 'var(--cyan-light)', purple: 'var(--purple-light)', amber: 'var(--warning)', red: 'var(--danger)', muted: 'var(--text-secondary)' }[tone];
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 14px', borderBottom: isLast ? 'none' : '1px solid rgba(255,255,255,0.04)', cursor: 'pointer' }}>
      <div style={{ width: 36, height: 36, borderRadius: 10, background: toneBg, border: `1px solid ${toneBg}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={18} color={toneCol} fill={1} />
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>{title}</div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{sub}</div>
      </div>
      <Icon name="chevron_right" size={20} color="var(--text-faint)" />
    </div>
  );
};

const EmptyState = ({ icon, title, desc, cta }) => (
  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', padding: '60px 24px' }}>
    <div style={{
      width: 72, height: 72, borderRadius: 22,
      background: 'rgba(0,209,255,0.06)', border: '1px solid rgba(0,209,255,0.12)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 20,
      boxShadow: '0 0 32px rgba(0,209,255,0.12)',
    }}>
      <Icon name={icon} size={36} color="var(--cyan-light)" />
    </div>
    <div className="bv-title" style={{ marginBottom: 8 }}>{title}</div>
    <div style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.6, maxWidth: 260 }}>{desc}</div>
    {cta && <div style={{ marginTop: 20 }}><GradientButton>{cta}</GradientButton></div>}
  </div>
);

Object.assign(window, { CommandCenter, CompaniesScreen, WorkflowsScreen, ApprovalsScreen, MoreScreen, EmptyState, COMPANIES, WORKFLOWS, RECENT_RUNS, APPROVALS, ACTIVITY });
