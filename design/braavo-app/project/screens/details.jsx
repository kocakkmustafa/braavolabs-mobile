// Detail screens — Company, Workflow, Drafts, Risk, Analytics, Settings, Notifications

const CompanyDetail = () => (
  <div className="bv-screen">
    <BackHeader title="" trailing={
      <div style={{ width: 40, height: 40, borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
        <Icon name="more_horiz" size={20} color="var(--text-secondary)" />
      </div>
    } />
    <div className="bv-scroll" style={{ padding: '0 16px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '8px 0 20px' }}>
        <Avatar name="Foundry Outbound" size="xl" hue={280} />
        <div className="bv-headline" style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
          Foundry Outbound <StatusDot status="running" ping size={9} />
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>Active · 142 runs · $384 spent</div>
      </div>

      <GlassCard style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          Cold-email pipelines targeting fintech CFOs at 50-200 headcount companies. Maintains lead lists, drafts personalised outreach, and queues replies for review.
        </div>
        <div style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap' }}>
          <Pill tone="cyan">Outreach</Pill>
          <Pill tone="purple">Lead-gen</Pill>
          <Pill tone="muted">B2B</Pill>
          <Pill tone="muted">Fintech</Pill>
        </div>
      </GlassCard>

      <div style={{ display: 'flex', gap: 10, padding: '0 0 16px' }}>
        <GhostButton full icon="pause">Pause</GhostButton>
        <DangerButton full icon="archive">Archive</DangerButton>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
        <GlassCard padding={14}>
          <Icon name="person" size={18} color="var(--cyan-light)" />
          <div className="bv-numeric" style={{ fontSize: 22, marginTop: 8 }}>4</div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.06 }}>Agents</div>
        </GlassCard>
        <GlassCard padding={14}>
          <Icon name="account_tree" size={18} color="var(--purple-light)" />
          <div className="bv-numeric" style={{ fontSize: 22, marginTop: 8 }}>3</div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.06 }}>Pipelines</div>
        </GlassCard>
      </div>

      <SectionHead title="Workflows" />
      <GlassCard style={{ marginBottom: 16 }}>
        <PipelineRow name="Daily prospect refresh" status="running" steps={5} />
        <PipelineRow name="Reply triage" status="completed" steps={3} />
        <PipelineRow name="Apollo enrichment" status="paused" steps={4} isLast />
      </GlassCard>

      <SectionHead title="Recent activity" />
      <GlassCard style={{ marginBottom: 20 }}>
        {ACTIVITY.slice(0, 4).map((a, i) => <ActivityRow key={i} {...a} isLast={i === 3} />)}
      </GlassCard>
    </div>
  </div>
);

const WorkflowDetail = () => (
  <div className="bv-screen">
    <BackHeader title="Cold-outreach digest" trailing={<Icon name="more_horiz" size={22} color="var(--text-secondary)" style={{ padding: 10 }} />} />
    <div className="bv-scroll" style={{ padding: '0 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 4px 16px' }}>
        <StatusPill status="running" />
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Step 3 of 6 · 2m elapsed</span>
      </div>

      <GlassCard style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          Builds the day's prospect list, drafts personalised emails, queues approvals over $25, and posts a digest to Slack.
        </div>
      </GlassCard>

      <GradientButton full icon="play_arrow" style={{ marginBottom: 16 }}>Run pipeline</GradientButton>

      <SectionHead title="Steps" />
      <GlassCard padding={0}>
        {[
          { n: 1, name: 'Pull fresh prospects', desc: '24 new contacts from Apollo', status: 'completed' },
          { n: 2, name: 'Enrich with firmographics', desc: 'Headcount, funding, tech stack', status: 'completed' },
          { n: 3, name: 'Draft outreach', desc: 'Personalised by role · GPT-4', status: 'running' },
          { n: 4, name: 'Approval gate', desc: 'Auto if total < $25', status: 'pending' },
          { n: 5, name: 'Send via Mailgun', desc: '24 messages over 2h', status: 'pending' },
          { n: 6, name: 'Post Slack digest', desc: '#outbound channel', status: 'pending' },
        ].map((s, i, arr) => (
          <div key={s.n} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px', borderBottom: i === arr.length - 1 ? 'none' : '1px solid rgba(255,255,255,0.04)' }}>
            <div style={{
              width: 28, height: 28, borderRadius: '50%', flexShrink: 0,
              background: s.status === 'completed' ? 'rgba(52,211,153,0.18)' : s.status === 'running' ? 'rgba(0,209,255,0.18)' : 'rgba(255,255,255,0.05)',
              border: `1px solid ${s.status === 'completed' ? 'rgba(52,211,153,0.40)' : s.status === 'running' ? 'rgba(0,209,255,0.45)' : 'rgba(255,255,255,0.08)'}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 12, fontWeight: 700,
              color: s.status === 'completed' ? 'var(--success)' : s.status === 'running' ? 'var(--cyan-light)' : 'var(--text-muted)',
            }}>
              {s.status === 'completed' ? <Icon name="check" size={14} color="var(--success)" /> : s.n}
            </div>
            <div style={{ flex: 1, paddingTop: 2 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{s.name}</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{s.desc}</div>
            </div>
            {s.status === 'running' && <StatusDot status="running" ping size={7} />}
          </div>
        ))}
      </GlassCard>

      <div style={{ height: 16 }} />
      <GlassCard padding={12} style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(52,211,153,0.06)', borderColor: 'rgba(52,211,153,0.20)' }}>
        <Icon name="check_circle" size={18} color="var(--success)" fill={1} />
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', flex: 1 }}>Last run completed in 4m 12s · 24 emails sent</div>
      </GlassCard>
    </div>
  </div>
);

const DRAFTS = [
  { channel: 'Email', tone: 'cyan', status: 'draft', ago: '6m', title: 'Re: Q4 fintech ops outlook',
    body: 'Hey Marcus — saw your post on RPA fatigue. We just shipped an integration that cuts reconciliation time by half…' },
  { channel: 'Blog', tone: 'purple', status: 'draft', ago: '32m', title: 'AI ops for solo founders',
    body: 'You\'re running three businesses on a single laptop. Here\'s a five-step audit to find which loops your AI can own this week.' },
  { channel: 'LinkedIn', tone: 'cyan', status: 'published', ago: '2h', title: 'Why we stopped writing weekly digests',
    body: 'Three months ago we automated our newsletter. Open rates dropped 18% in week one. Here\'s what we changed…' },
];

const DraftsScreen = () => (
  <div className="bv-screen">
    <BackHeader title="Drafts" />
    <FilterPills options={['ALL', 'Parallel', 'Foundry', 'Halo']} value="ALL" onChange={()=>{}} />
    <div className="bv-scroll" style={{ padding: '0 16px' }}>
      <div className="bv-stagger">
        {DRAFTS.map((d, i) => (
          <GlassCard key={i} style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <Pill tone={d.tone}>{d.channel}</Pill>
              <StatusDot status={d.status === 'draft' ? 'paused' : 'completed'} size={6} />
              <span style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'capitalize' }}>{d.status}</span>
              <div style={{ flex: 1 }} />
              <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>{d.ago} ago</span>
            </div>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>{d.title}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5,
              display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{d.body}</div>
            {d.status === 'draft' && (
              <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
                <GhostButton full icon="check">Approve</GhostButton>
                <GradientButton full icon="send">Publish</GradientButton>
              </div>
            )}
          </GlassCard>
        ))}
      </div>
    </div>
  </div>
);

const RISKS = [
  { sev: 'high', type: 'Compliance', icon: 'gavel', msg: 'Outreach copy claimed "SOC 2 certified" — agent has no source for this. Held for review.', ago: '4m' },
  { sev: 'high', type: 'Spend cap', icon: 'paid', msg: 'Foundry Outbound projected to exceed $400 monthly cap by Friday at current rate.', ago: '38m' },
  { sev: 'medium', type: 'Tone', icon: 'campaign', msg: 'Reply draft tone scored 0.3 (default 0.6+) — read as defensive. Suggested rewrite attached.', ago: '1h' },
  { sev: 'medium', type: 'Duplicate', icon: 'content_copy', msg: 'Detected 3 prospects already contacted in last 30d — auto-removed from today\'s send.', ago: '2h' },
  { sev: 'low', type: 'Latency', icon: 'speed', msg: 'Apollo enrichment took 14s (p95: 6s) — non-blocking, will retry next run.', ago: '3h' },
];

const RiskShieldScreen = () => (
  <div className="bv-screen">
    <BackHeader title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><Icon name="shield" size={22} color="var(--danger)" fill={1} />Risk Shield</span>} />
    <div className="bv-scroll" style={{ padding: '0 16px' }}>
      <GlassCard padding={12} style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div className="bv-numeric" style={{ fontSize: 20 }}>2 high <span style={{ color: 'var(--text-muted)', fontSize: 13, fontWeight: 500 }}>· 2 med · 1 low</span></div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>last 24 hours</div>
        </div>
        <Pill tone="green"><Icon name="trending_down" size={12} />vs last week</Pill>
      </GlassCard>
      <div className="bv-stagger">
        {RISKS.map((r, i) => {
          const tone = r.sev === 'high' ? 'red' : r.sev === 'medium' ? 'amber' : 'cyan';
          const col = r.sev === 'high' ? 'var(--danger)' : r.sev === 'medium' ? 'var(--warning)' : 'var(--cyan-light)';
          const bg = r.sev === 'high' ? 'rgba(248,113,113,0.06)' : r.sev === 'medium' ? 'rgba(251,191,36,0.05)' : 'rgba(0,209,255,0.04)';
          const border = r.sev === 'high' ? 'rgba(248,113,113,0.25)' : r.sev === 'medium' ? 'rgba(251,191,36,0.20)' : 'rgba(0,209,255,0.15)';
          return (
            <GlassCard key={i} style={{ marginBottom: 12, background: bg, borderColor: border, position: 'relative', overflow: 'hidden' }}>
              <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, background: col, boxShadow: `0 0 12px ${col}` }} />
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ width: 32, height: 32, borderRadius: 9, background: `${col}22`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Icon name={r.icon} size={16} color={col} fill={1} />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <Pill tone={tone}>{r.sev}</Pill>
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>{r.type}</span>
                    <div style={{ flex: 1 }} />
                    <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>{r.ago}</span>
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--text-primary)', lineHeight: 1.5 }}>{r.msg}</div>
                </div>
              </div>
            </GlassCard>
          );
        })}
      </div>
    </div>
  </div>
);

const SPEND_TREND = [120, 140, 130, 165, 155, 180, 195, 175, 210, 245, 230, 260, 275, 290];

const AnalyticsScreen = () => (
  <div className="bv-screen">
    <BackHeader title="Analytics" />
    <div className="bv-scroll" style={{ padding: '0 16px' }}>
      <GlassCard style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 8 }}>
          <div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.08, fontWeight: 600 }}>Spend trend · 14d</div>
            <div className="bv-numeric" style={{ fontSize: 30, marginTop: 6 }}>$1,284</div>
          </div>
          <Pill tone="green"><Icon name="trending_up" size={12} />+18%</Pill>
        </div>
        <div style={{ marginTop: 12 }}>
          <SparkLine values={SPEND_TREND} w={304} h={70} color="#00d1ff" />
        </div>
      </GlassCard>

      <SectionHead title="Agents" />
      {[
        { name: 'Mira', role: 'Outreach writer · Foundry', success: 96, runs: 312, spend: 184, avg: '3.2s' },
        { name: 'Vox', role: 'Brand voice · Parallel', success: 94, runs: 142, spend: 92, avg: '2.1s' },
        { name: 'Sentry', role: 'Risk reviewer · all', success: 99, runs: 847, spend: 14, avg: '0.4s' },
      ].map((a, i) => (
        <GlassCard key={i} style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
            <Avatar name={a.name} hue={160 + i * 60} style={{ width: 36, height: 36, fontSize: 13, borderRadius: 11 }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{a.name}</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{a.role}</div>
            </div>
            <div className="bv-numeric" style={{ fontSize: 22, color: 'var(--success)' }}>{a.success}%</div>
          </div>
          <div style={{ display: 'flex', gap: 14, fontSize: 11, color: 'var(--text-muted)' }}>
            <div><span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>{a.runs}</span> runs</div>
            <div>·</div>
            <div><span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>${a.spend}</span> spend</div>
            <div>·</div>
            <div><span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>{a.avg}</span> avg</div>
          </div>
        </GlassCard>
      ))}

      <div style={{ height: 12 }} />
      <SectionHead title="Tool usage" />
      <GlassCard>
        <BarChart data={[
          { label: 'GPT-4', value: 412 },
          { label: 'Claude Sonnet', value: 287 },
          { label: 'Apollo', value: 142 },
          { label: 'Mailgun', value: 96 },
          { label: 'Webflow', value: 38 },
        ]} />
      </GlassCard>
    </div>
  </div>
);

const SettingsScreen = () => (
  <div className="bv-screen">
    <BackHeader title="Settings" />
    <div className="bv-scroll" style={{ padding: '0 16px' }}>
      <GlassCard style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 14 }}>
        <Avatar name="Alex Marin" size="lg" hue={210} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700, fontFamily: 'var(--font-display)' }}>Alex Marin</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>alex@parallel.studio</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <Pill tone="cyan">Parallel Studio</Pill>
            <Pill tone="purple">Pro trial</Pill>
          </div>
        </div>
      </GlassCard>

      <GlassCard style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>Trial</div>
          <div className="bv-numeric" style={{ fontSize: 13, color: 'var(--text-primary)' }}>624 / 1,000 runs</div>
        </div>
        <div style={{ height: 6, background: 'rgba(255,255,255,0.05)', borderRadius: 999, overflow: 'hidden' }}>
          <div style={{ width: '62%', height: '100%', background: 'var(--gradient-brand)', borderRadius: 999, boxShadow: '0 0 12px rgba(0,209,255,0.40)' }} />
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>Trial ends in 12 days · upgrade anytime</div>
      </GlassCard>

      <GlassCard padding={0} style={{ marginBottom: 20 }}>
        <MoreRow icon="notifications" tone="cyan" title="Notifications" sub="Push & email channels" />
        <MoreRow icon="credit_card" tone="purple" title="Billing & plan" sub="Pro trial · upgrade" />
        <MoreRow icon="open_in_new" tone="muted" title="Open web dashboard" sub="braavolabs.app" />
        <MoreRow icon="help" tone="muted" title="Help & support" sub="Docs, status, contact" isLast />
      </GlassCard>
      <DangerButton full icon="logout" style={{ marginBottom: 12 }}>Sign out</DangerButton>
      <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-faint)', padding: '8px 0' }}>Braavo v1.4.2 · build 8421</div>
    </div>
  </div>
);

const NotificationsSettings = ({ disabled = false }) => {
  const [t, setT] = useState({ approvals: true, risk: true, runs: false, drafts: true });
  return (
    <div className="bv-screen">
      <BackHeader title="Notifications" />
      <div className="bv-scroll" style={{ padding: '0 16px' }}>
        <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: '0 4px 16px', lineHeight: 1.5 }}>Pick which alerts reach you on this device.</div>
        {disabled && (
          <GlassCard padding={12} style={{ marginBottom: 16, background: 'rgba(251,191,36,0.06)', borderColor: 'rgba(251,191,36,0.30)', display: 'flex', alignItems: 'center', gap: 10 }}>
            <Icon name="notifications_off" size={18} color="var(--warning)" fill={1} />
            <div style={{ flex: 1, fontSize: 12, color: 'var(--text-secondary)' }}>Push is off for Braavo at the OS level.</div>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--cyan-light)' }}>Open settings</div>
          </GlassCard>
        )}
        <GlassCard padding={0}>
          {[
            { k: 'approvals', icon: 'verified_user', tone: 'amber', name: 'Approvals', desc: 'When the AI needs your call' },
            { k: 'risk', icon: 'shield', tone: 'red', name: 'Risk Shield', desc: 'High-severity events only' },
            { k: 'runs', icon: 'play_circle', tone: 'cyan', name: 'Pipeline runs', desc: 'Start, finish, and failures' },
            { k: 'drafts', icon: 'article', tone: 'purple', name: 'Drafts', desc: 'New content waiting for publish' },
          ].map((row, i, arr) => {
            const tb = { cyan: 'rgba(0,209,255,0.10)', purple: 'rgba(109,17,173,0.18)', amber: 'rgba(251,191,36,0.10)', red: 'rgba(248,113,113,0.10)' }[row.tone];
            const tc = { cyan: 'var(--cyan-light)', purple: 'var(--purple-light)', amber: 'var(--warning)', red: 'var(--danger)' }[row.tone];
            return (
              <div key={row.k} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px', borderBottom: i === arr.length - 1 ? 'none' : '1px solid rgba(255,255,255,0.04)' }}>
                <div style={{ width: 36, height: 36, borderRadius: 10, background: tb, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Icon name={row.icon} size={18} color={tc} fill={1} />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>{row.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{row.desc}</div>
                </div>
                <Toggle on={t[row.k]} onChange={(v) => setT({ ...t, [row.k]: v })} />
              </div>
            );
          })}
        </GlassCard>
      </div>
    </div>
  );
};

Object.assign(window, {
  CompanyDetail, WorkflowDetail, DraftsScreen, RiskShieldScreen,
  AnalyticsScreen, SettingsScreen, NotificationsSettings,
});
