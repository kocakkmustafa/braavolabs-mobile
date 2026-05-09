// System states — Empty, Skeleton, Error, Push notifications

const SkeletonScreen = () => (
  <div className="bv-screen">
    <Header logo title="Command Center" sub="Loading…" />
    <div className="bv-scroll" style={{ padding: '0 16px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
        {[0,1,2,3].map(i => (
          <GlassCard key={i} padding={14}>
            <Skeleton w={32} h={32} r={9} />
            <Skeleton w={64} h={26} r={6} style={{ marginTop: 12 }} />
            <Skeleton w={80} h={10} r={4} style={{ marginTop: 8 }} />
          </GlassCard>
        ))}
      </div>
      <GlassCard style={{ marginBottom: 16 }}>
        <Skeleton w={120} h={12} r={4} style={{ marginBottom: 16 }} />
        {[0,1,2,3].map(i => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0' }}>
            <Skeleton w={40} h={40} r={12} />
            <div style={{ flex: 1 }}>
              <Skeleton w="60%" h={12} r={4} />
              <Skeleton w="40%" h={10} r={4} style={{ marginTop: 6 }} />
            </div>
          </div>
        ))}
      </GlassCard>
    </div>
    <TabBar active="home" />
  </div>
);

const ErrorScreen = () => (
  <div className="bv-screen">
    <BackHeader title="" />
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 32, textAlign: 'center' }}>
      <div style={{
        width: 60, height: 60, borderRadius: 18,
        background: 'rgba(248,113,113,0.08)', border: '1px solid rgba(248,113,113,0.24)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 18,
      }}>
        <Icon name="cloud_off" size={28} color="var(--danger)" />
      </div>
      <div className="bv-title" style={{ marginBottom: 8 }}>We lost the line</div>
      <div style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.6, maxWidth: 280, marginBottom: 24 }}>
        Couldn't reach Braavo's API. Your sentinels keep running — we just can't show their state right now.
      </div>
      <GhostButton icon="refresh">Retry</GhostButton>
    </div>
  </div>
);

const EmptyScreen = () => (
  <div className="bv-screen">
    <Header title="AI Workflows" />
    <EmptyState icon="account_tree"
      title="No workflows yet"
      desc="Workflows let your AI run multi-step processes — fetch, decide, draft, send. Build your first on the web dashboard."
      cta="Open dashboard" />
    <TabBar active="workflows" />
  </div>
);

// ───── Push notification preview ─────
const LockScreen = () => (
  <div className="bv-screen" style={{
    background: 'url("https://images.unsplash.com/photo-1419242902214-272b3f66ee7a?w=800") center/cover',
    backgroundColor: '#0a0d14',
    position: 'relative',
  }}>
    <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(5,8,16,0.55) 0%, rgba(5,8,16,0.85) 100%)' }} />
    <div style={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column' }}>
      <div style={{ paddingTop: 56, textAlign: 'center', color: '#fff' }}>
        <div style={{ fontSize: 14, opacity: 0.85, fontWeight: 500 }}>Tuesday, May 7</div>
        <div style={{ fontSize: 76, fontWeight: 200, lineHeight: 1, letterSpacing: -3, marginTop: 4 }}>9:41</div>
      </div>
      <div style={{ flex: 1 }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 12px 100px' }}>
        {[
          { icon: 'verified_user', tone: 'amber', app: 'BRAAVO', title: 'Approval needed', body: 'Foundry · Send 24-email burst · $48', ago: '8m ago' },
          { icon: 'shield', tone: 'red', app: 'BRAAVO', title: 'High-severity risk', body: 'Outreach claim flagged in Foundry — held.', ago: '32m ago' },
          { icon: 'article', tone: 'purple', app: 'BRAAVO', title: 'Draft ready to publish', body: '"AI ops for solo founders" · 1,840 words', ago: '1h ago' },
        ].map((n, i) => (
          <div key={i} style={{
            display: 'flex', alignItems: 'flex-start', gap: 10,
            padding: 12, borderRadius: 16,
            background: 'rgba(20,22,28,0.55)',
            backdropFilter: 'blur(24px) saturate(1.4)',
            WebkitBackdropFilter: 'blur(24px) saturate(1.4)',
            border: '1px solid rgba(255,255,255,0.08)',
            color: '#fff',
          }}>
            <div style={{
              width: 38, height: 38, borderRadius: 9, flexShrink: 0,
              background: 'linear-gradient(135deg, #050810, #1a1e28)',
              border: '1px solid rgba(255,255,255,0.10)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: 'inset 0 0 12px rgba(26,58,255,0.40)',
            }}>
              <HelmetLogo size={26} glow={false} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.6, color: 'rgba(255,255,255,0.65)' }}>{n.app}</span>
                <div style={{ flex: 1 }} />
                <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)' }}>{n.ago}</span>
              </div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{n.title}</div>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.75)', marginTop: 2 }}>{n.body}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  </div>
);

Object.assign(window, { SkeletonScreen, ErrorScreen, EmptyScreen, LockScreen });
