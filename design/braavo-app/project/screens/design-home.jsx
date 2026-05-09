// Design home — system overview, swatches, type, components

const Swatch = ({ name, hex, light }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
    <div style={{
      width: '100%', height: 64, borderRadius: 12, background: hex,
      border: '1px solid rgba(255,255,255,0.06)',
      boxShadow: hex.includes('00d1ff') || hex.includes('1a3aff') ? '0 0 18px ' + hex + '44' : 'none',
    }} />
    <div style={{ fontSize: 11, color: light ? 'var(--text-secondary)' : 'var(--text-primary)', fontWeight: 600 }}>{name}</div>
    <div style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{hex}</div>
  </div>
);

const DesignHome = () => (
  <div className="bv-screen">
    <Header logo title="Braavo" sub="Design system · v1.0" />
    <div className="bv-scroll" style={{ padding: '0 16px 16px' }}>
      {/* Brand mark hero */}
      <GlassCard style={{ marginBottom: 16, padding: 20, textAlign: 'center', position: 'relative', overflow: 'hidden' }}>
        <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(circle at 50% 40%, rgba(26,58,255,0.20), transparent 60%)' }} />
        <div style={{ position: 'relative' }}>
          <HelmetLogo size={88} />
          <div className="bv-display bv-grad-text" style={{ fontSize: 28, marginTop: 14 }}>BRAAVO</div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.4, marginTop: 4 }}>Sentinel for autonomous ops</div>
        </div>
      </GlassCard>

      <SectionHead title="Palette" />
      <GlassCard style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.06, fontWeight: 600, marginBottom: 8 }}>Voids</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 8, marginBottom: 14 }}>
          <Swatch name="Deepest" hex="#050810" />
          <Swatch name="Base" hex="#0a0d14" />
          <Swatch name="Surface" hex="#0f1219" />
          <Swatch name="Elevated" hex="#1a1e28" />
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.06, fontWeight: 600, marginBottom: 8 }}>Cobalt &amp; Cyan</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 8, marginBottom: 14 }}>
          <Swatch name="Cobalt glow" hex="#1a3aff" />
          <Swatch name="Cobalt deep" hex="#0033cc" />
          <Swatch name="Cyan bright" hex="#00d1ff" />
          <Swatch name="Cyan light" hex="#a4e6ff" />
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.06, fontWeight: 600, marginBottom: 8 }}>Purple &amp; Steel</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 8, marginBottom: 14 }}>
          <Swatch name="Purple" hex="#6d11ad" />
          <Swatch name="Pur light" hex="#e0b6ff" />
          <Swatch name="Steel hi" hex="#c8ced6" />
          <Swatch name="Steel mid" hex="#6b7280" />
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.06, fontWeight: 600, marginBottom: 8 }}>Semantic</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 8 }}>
          <Swatch name="Success" hex="#34d399" />
          <Swatch name="Warning" hex="#fbbf24" />
          <Swatch name="Danger" hex="#f87171" />
          <Swatch name="Info" hex="#a4e6ff" />
        </div>
      </GlassCard>

      <SectionHead title="Typography" />
      <GlassCard style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div style={{ fontSize: 10, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.08, marginBottom: 4, fontFamily: 'var(--font-mono)' }}>Space Grotesk · Display 32</div>
            <div className="bv-display">Sentinels watch.</div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.08, marginBottom: 4, fontFamily: 'var(--font-mono)' }}>Space Grotesk · Headline 24</div>
            <div className="bv-headline">Command Center, calmly.</div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.08, marginBottom: 4, fontFamily: 'var(--font-mono)' }}>Space Grotesk · Title 18</div>
            <div className="bv-title">Three approvals waiting</div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.08, marginBottom: 4, fontFamily: 'var(--font-mono)' }}>Inter · Body 14</div>
            <div className="bv-body" style={{ color: 'var(--text-secondary)' }}>Body copy stays at 4.5:1 contrast against the deepest voids.</div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.08, marginBottom: 4, fontFamily: 'var(--font-mono)' }}>Numerics · Space Grotesk 700</div>
            <div className="bv-numeric" style={{ fontSize: 30 }}>$1,284 · 98.2%</div>
          </div>
        </div>
      </GlassCard>

      <SectionHead title="Components" />
      <GlassCard style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          <Pill tone="cyan">Active</Pill>
          <Pill tone="green">Done</Pill>
          <Pill tone="amber">Pending</Pill>
          <Pill tone="red">Failed</Pill>
          <Pill tone="purple">Cancelled</Pill>
          <Pill tone="muted">Draft</Pill>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 14, alignItems: 'center' }}>
          <StatusDot status="running" ping size={10} />
          <StatusDot status="completed" size={10} />
          <StatusDot status="paused" size={10} />
          <StatusDot status="failed" size={10} />
          <StatusDot status="cancelled" size={10} />
          <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 8 }}>status dots · 1 with ping</span>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          <GradientButton icon="bolt">Primary</GradientButton>
          <GhostButton icon="refresh">Ghost</GhostButton>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          <DangerButton icon="close">Reject</DangerButton>
          <Toggle on />
          <div style={{ width: 8 }} />
          <Toggle on={false} />
        </div>
      </GlassCard>

      <SectionHead title="Animations" />
      <GlassCard style={{ marginBottom: 16 }}>
        {[
          ['mesh-drift', 'Background atmosphere — 20s loop'],
          ['status-ping', 'Outward ring on running pipelines'],
          ['shimmer-load', 'Skeleton sweep · 1.5s'],
          ['pulse-glow', 'Cyan glow on action-needed'],
          ['stagger-fade', 'List entry · 50ms offsets'],
          ['gradient-shift', 'Primary CTA idle cycle'],
          ['metallic-sheen', 'Diagonal highlight every 8s'],
          ['risk-flash', 'Red→amber edge on first paint'],
          ['live-tick', 'Header nudge on poll'],
          ['glass-rise', 'Card enter · 12px / 400ms'],
          ['count-up', 'Metric values from 0 → target'],
          ['neural-flow', 'Pipeline path stroke draw'],
        ].map(([n, d]) => (
          <div key={n} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--cyan-light)', minWidth: 110 }}>{n}</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', flex: 1 }}>{d}</div>
          </div>
        ))}
      </GlassCard>

      <SectionHead title="Navigation map" />
      <GlassCard padding={14}>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.7, fontFamily: 'var(--font-mono)' }}>
          <div>• Auth · splash, login, register, forgot</div>
          <div>• Home <span style={{ color: 'var(--text-faint)' }}>(Command Center)</span></div>
          <div>• Companies → detail</div>
          <div>• Workflows → detail</div>
          <div>• Approvals · pending / approved / rejected</div>
          <div>• More
            <div style={{ paddingLeft: 14 }}>↳ Drafts</div>
            <div style={{ paddingLeft: 14 }}>↳ Risk Shield</div>
            <div style={{ paddingLeft: 14 }}>↳ Analytics</div>
            <div style={{ paddingLeft: 14 }}>↳ Settings → Notifications</div>
          </div>
        </div>
      </GlassCard>
    </div>
  </div>
);

Object.assign(window, { DesignHome });
