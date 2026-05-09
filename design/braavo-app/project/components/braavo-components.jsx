// Braavolabs base components — load after React/Babel
// Exports global components for screen files to use.

const { useState, useEffect, useRef, useMemo, Fragment } = React;

// ───── Icon (Material Symbols) ─────
const Icon = ({ name, size = 20, color, style = {}, fill = 0, weight = 400 }) => (
  <span className="bv-icon" style={{
    fontSize: size,
    color: color || 'inherit',
    fontVariationSettings: `'FILL' ${fill}, 'wght' ${weight}, 'GRAD' 0, 'opsz' 24`,
    ...style,
  }}>{name}</span>
);

// ───── Logo (knight helmet — original geometric mark) ─────
const HelmetLogo = ({ size = 48, glow = true }) => (
  <div style={{ width: size, height: size, position: 'relative', display: 'inline-block' }}>
    {glow && <div style={{
      position: 'absolute', inset: -size * 0.3, borderRadius: '50%',
      background: 'radial-gradient(circle, rgba(26,58,255,0.5) 0%, rgba(0,51,204,0.25) 30%, transparent 70%)',
      filter: 'blur(8px)', pointerEvents: 'none',
    }} />}
    <svg width={size} height={size} viewBox="0 0 48 48" style={{ position: 'relative', zIndex: 1 }}>
      <defs>
        <linearGradient id="helmet-metal" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#c8ced6"/>
          <stop offset="40%" stopColor="#6b7280"/>
          <stop offset="100%" stopColor="#2d3340"/>
        </linearGradient>
        <linearGradient id="helmet-rim" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#00d1ff"/>
          <stop offset="100%" stopColor="#1a3aff"/>
        </linearGradient>
      </defs>
      {/* helmet silhouette — geometric warrior */}
      <path d="M24 5 L36 11 L38 22 L36 33 L31 39 L24 41 L17 39 L12 33 L10 22 L12 11 Z"
            fill="url(#helmet-metal)" stroke="url(#helmet-rim)" strokeWidth="0.7"/>
      {/* visor slit */}
      <rect x="14" y="20" width="20" height="3" fill="#050810" opacity="0.85"/>
      {/* top crest ridge */}
      <path d="M24 5 L24 19" stroke="#2d3340" strokeWidth="1.2" opacity="0.6"/>
      {/* hammered facets */}
      <path d="M12 11 L17 14 M36 11 L31 14 M14 28 L20 30 M34 28 L28 30" stroke="#c8ced6" strokeWidth="0.4" opacity="0.4"/>
      {/* rim highlight */}
      <path d="M10 22 L12 11 L24 5 L36 11 L38 22" stroke="url(#helmet-rim)" strokeWidth="1" fill="none" opacity="0.7"/>
    </svg>
  </div>
);

// ───── Status dot ─────
const StatusDot = ({ status = 'running', ping = false, size = 8 }) => (
  <span className={`bv-dot bv-${status} ${ping ? 'bv-ping' : ''}`} style={{ width: size, height: size }} />
);

// ───── GlassCard ─────
const GlassCard = ({ children, className = '', style = {}, onClick, padding = 16 }) => (
  <div className={`bv-glass ${className}`} onClick={onClick}
    style={{ padding, cursor: onClick ? 'pointer' : 'default', ...style }}>
    {children}
  </div>
);

// ───── Avatar (gradient initials) ─────
const Avatar = ({ name, size = 'md', hue, style = {} }) => {
  const cls = size === 'lg' ? 'lg' : size === 'xl' ? 'xl' : '';
  const initials = (name || '?').split(/\s+/).slice(0, 2).map(s => s[0]).join('').toUpperCase();
  const bg = hue ? `linear-gradient(135deg, oklch(0.7 0.18 ${hue}) 0%, oklch(0.45 0.20 ${(hue + 60) % 360}) 100%)` : undefined;
  return (
    <div className={`bv-avatar ${cls}`} style={{ background: bg, ...style }}>{initials}</div>
  );
};

// ───── Pill ─────
const Pill = ({ tone = 'cyan', children, style = {} }) => (
  <span className={`bv-pill bv-pill-${tone}`} style={style}>{children}</span>
);

// ───── Status pill ─────
const STATUS_TONE = {
  running: 'cyan', completed: 'green', paused: 'amber', failed: 'red', cancelled: 'purple',
  active: 'cyan', draft: 'muted', archived: 'muted',
  pending: 'amber', approved: 'green', rejected: 'red',
  high: 'red', medium: 'amber', low: 'cyan',
};
const StatusPill = ({ status }) => (
  <span className={`bv-pill bv-pill-${STATUS_TONE[status] || 'muted'}`}
    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
    <StatusDot status={status === 'active' || status === 'running' ? 'running' : status === 'pending' ? 'paused' : status === 'approved' ? 'completed' : status === 'rejected' ? 'failed' : status} size={6} />
    {status}
  </span>
);

// ───── Buttons ─────
const GradientButton = ({ children, icon, full, onClick, style = {} }) => (
  <button className="bv-btn bv-btn-primary" onClick={onClick}
    style={{ width: full ? '100%' : undefined, ...style }}>
    {icon && <Icon name={icon} size={18} />}
    <span style={{ position: 'relative', zIndex: 1 }}>{children}</span>
  </button>
);
const GhostButton = ({ children, icon, full, onClick, style = {} }) => (
  <button className="bv-btn bv-btn-ghost" onClick={onClick}
    style={{ width: full ? '100%' : undefined, ...style }}>
    {icon && <Icon name={icon} size={18} />}
    {children}
  </button>
);
const DangerButton = ({ children, icon, full, onClick, style = {} }) => (
  <button className="bv-btn bv-btn-danger" onClick={onClick}
    style={{ width: full ? '100%' : undefined, ...style }}>
    {icon && <Icon name={icon} size={18} />}
    {children}
  </button>
);

// ───── Toggle ─────
const Toggle = ({ on, onChange }) => (
  <div className={`bv-toggle ${on ? 'on' : ''}`} onClick={() => onChange && onChange(!on)} role="switch" aria-checked={on} />
);

// ───── Input ─────
const Input = ({ icon, value, onChange, placeholder, type = 'text', trailing }) => (
  <div className="bv-input">
    {icon && <Icon name={icon} size={18} color="var(--text-muted)" />}
    <input type={type} value={value || ''} onChange={e => onChange && onChange(e.target.value)} placeholder={placeholder} />
    {trailing}
  </div>
);

// ───── Skeleton ─────
const Skeleton = ({ w = '100%', h = 14, r = 6, style = {} }) => (
  <div className="bv-skeleton" style={{ width: w, height: h, borderRadius: r, ...style }} />
);

// ───── Segmented tabs ─────
const SegmentedTabs = ({ options, value, onChange }) => (
  <div style={{
    display: 'flex', padding: 4, gap: 4,
    background: 'rgba(255,255,255,0.04)',
    border: '1px solid rgba(255,255,255,0.06)',
    borderRadius: 14,
    margin: '0 16px 16px',
  }}>
    {options.map(opt => {
      const active = value === opt.value;
      return (
        <div key={opt.value} onClick={() => onChange && onChange(opt.value)} style={{
          flex: 1, textAlign: 'center', padding: '8px 10px',
          borderRadius: 10, cursor: 'pointer',
          fontSize: 12, fontWeight: 600, letterSpacing: 0.04, textTransform: 'uppercase',
          color: active ? '#050810' : 'var(--text-secondary)',
          background: active ? 'var(--gradient-brand)' : 'transparent',
          boxShadow: active ? '0 4px 12px rgba(0,209,255,0.20)' : 'none',
          transition: 'all 240ms var(--ease-out)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
        }}>
          {opt.label}
          {opt.count != null && <span style={{
            display: 'inline-flex', minWidth: 18, padding: '0 5px', height: 18, alignItems: 'center', justifyContent: 'center',
            borderRadius: 9, fontSize: 10, fontWeight: 700,
            background: active ? 'rgba(5,8,16,0.25)' : 'rgba(255,255,255,0.08)',
            color: active ? '#050810' : 'var(--text-secondary)',
          }}>{opt.count}</span>}
        </div>
      );
    })}
  </div>
);

// ───── Filter pills row ─────
const FilterPills = ({ options, value, onChange }) => (
  <div style={{
    display: 'flex', gap: 8, padding: '0 16px 12px',
    overflowX: 'auto', flexWrap: 'nowrap',
  }}>
    {options.map(o => (
      <div key={o} className={`bv-fpill ${value === o ? 'active' : ''}`}
        onClick={() => onChange && onChange(o)}>{o}</div>
    ))}
  </div>
);

// ───── MetricCard ─────
const MetricCard = ({ icon, label, value, subtitle, tone = 'cyan', live = false, animatedValue }) => {
  const toneBg = {
    cyan: 'rgba(0,209,255,0.10)',
    purple: 'rgba(109,17,173,0.18)',
    amber: 'rgba(251,191,36,0.10)',
    green: 'rgba(52,211,153,0.10)',
    red: 'rgba(248,113,113,0.10)',
  }[tone];
  const toneColor = {
    cyan: 'var(--cyan-light)', purple: 'var(--purple-light)', amber: 'var(--warning)', green: 'var(--success)', red: 'var(--danger)',
  }[tone];
  return (
    <GlassCard padding={14} style={{ position: 'relative' }}>
      {live && <div style={{ position: 'absolute', top: 12, right: 12 }}><StatusDot status="running" ping size={7} /></div>}
      <div style={{
        width: 32, height: 32, borderRadius: 9, background: toneBg,
        display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12,
      }}>
        <Icon name={icon} size={18} color={toneColor} fill={1} />
      </div>
      <div className="bv-numeric" style={{ fontSize: 26, color: 'var(--text-primary)', lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, textTransform: 'uppercase', letterSpacing: 0.06, fontWeight: 600 }}>{label}</div>
      {subtitle && <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>{subtitle}</div>}
    </GlassCard>
  );
};

// ───── CompanyRow ─────
const CompanyRow = ({ name, status, description, hue = 220, isLast }) => (
  <div style={{
    display: 'flex', alignItems: 'center', gap: 12,
    padding: '12px 0',
    borderBottom: isLast ? 'none' : '1px solid rgba(255,255,255,0.04)',
    cursor: 'pointer',
  }}>
    <Avatar name={name} hue={hue} />
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
        <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
        <StatusDot status={status === 'active' ? 'running' : status === 'paused' ? 'paused' : 'cancelled'} ping={status === 'active'} size={7} />
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{description}</div>
    </div>
    <Icon name="chevron_right" size={18} color="var(--text-faint)" />
  </div>
);

// ───── Pipeline row ─────
const PipelineRow = ({ name, status, steps, isLast }) => (
  <div style={{
    display: 'flex', alignItems: 'center', gap: 12,
    padding: '12px 0',
    borderBottom: isLast ? 'none' : '1px solid rgba(255,255,255,0.04)',
    cursor: 'pointer',
  }}>
    <div style={{
      width: 36, height: 36, borderRadius: 10,
      background: 'rgba(0,209,255,0.10)', border: '1px solid rgba(0,209,255,0.20)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <Icon name="account_tree" size={18} color="var(--cyan-light)" />
    </div>
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
        <StatusDot status={status} ping={status === 'running'} size={7} />
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{steps} steps</div>
    </div>
    <Icon name="chevron_right" size={18} color="var(--text-faint)" />
  </div>
);

// ───── Run row ─────
const RunRow = ({ id, ago, cost, status, riskFlash, isLast }) => (
  <div style={{
    display: 'flex', alignItems: 'center', gap: 12,
    padding: '12px 14px',
    borderBottom: isLast ? 'none' : '1px solid rgba(255,255,255,0.04)',
    position: 'relative',
    background: 'transparent',
  }} className={riskFlash ? 'bv-risk-flash' : ''}>
    <div style={{
      width: 3, alignSelf: 'stretch', borderRadius: 3,
      background: `var(--status-${status})`, boxShadow: status === 'running' ? `0 0 8px var(--status-${status})` : 'none',
      marginLeft: -8,
    }} />
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', fontFamily: 'var(--font-mono)' }}>{id}</div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{ago}</div>
    </div>
    <div style={{ textAlign: 'right' }}>
      <div className="bv-numeric" style={{ fontSize: 14, color: 'var(--text-primary)' }}>${cost}</div>
      <Pill tone={STATUS_TONE[status] || 'muted'} style={{ marginTop: 4 }}>{status}</Pill>
    </div>
  </div>
);

// ───── Sparkline ─────
const SparkLine = ({ values, w = 220, h = 56, color = '#00d1ff' }) => {
  if (!values || values.length === 0) return null;
  const min = Math.min(...values), max = Math.max(...values);
  const range = max - min || 1;
  const pts = values.map((v, i) => [
    (i / (values.length - 1)) * w,
    h - ((v - min) / range) * (h - 6) - 3,
  ]);
  // smooth path via quadratic mid-points
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    d += ` Q ${x1} ${y1} ${mx} ${my}`;
  }
  d += ` T ${pts[pts.length - 1][0]} ${pts[pts.length - 1][1]}`;
  const area = `${d} L ${w} ${h} L 0 ${h} Z`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block' }}>
      <defs>
        <linearGradient id={`spark-${color.slice(1)}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.30"/>
          <stop offset="100%" stopColor={color} stopOpacity="0"/>
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#spark-${color.slice(1)})`} />
      <path d={d} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
};

// ───── BarChart ─────
const BarChart = ({ data, max }) => {
  const m = max || Math.max(...data.map(d => d.value));
  const palette = ['#00d1ff', '#6d11ad', '#34d399', '#fbbf24', '#f472b6'];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {data.map((d, i) => (
        <div key={d.label}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: 12 }}>
            <span style={{ color: 'var(--text-secondary)' }}>{d.label}</span>
            <span className="bv-numeric" style={{ color: 'var(--text-primary)' }}>{d.value}</span>
          </div>
          <div style={{ height: 8, background: 'rgba(255,255,255,0.05)', borderRadius: 999, overflow: 'hidden' }}>
            <div style={{
              width: `${(d.value / m) * 100}%`, height: '100%',
              background: `linear-gradient(90deg, ${palette[i % palette.length]}, ${palette[(i + 1) % palette.length]})`,
              borderRadius: 999,
            }} />
          </div>
        </div>
      ))}
    </div>
  );
};

// ───── Tab bar ─────
const TabBar = ({ active = 'home', onChange }) => {
  const tabs = [
    { id: 'home', icon: 'space_dashboard', label: 'Home' },
    { id: 'companies', icon: 'workspaces', label: 'Companies' },
    { id: 'workflows', icon: 'account_tree', label: 'Workflows' },
    { id: 'approvals', icon: 'verified_user', label: 'Approvals', badge: 3 },
    { id: 'more', icon: 'menu', label: 'More' },
  ];
  return (
    <div className="bv-tabbar">
      {tabs.map(t => (
        <div key={t.id} className={`bv-tab ${active === t.id ? 'active' : ''}`} onClick={() => onChange && onChange(t.id)}>
          <div style={{ position: 'relative' }}>
            <Icon name={t.icon} size={22} fill={active === t.id ? 1 : 0} />
            {t.badge && active !== t.id && <div style={{
              position: 'absolute', top: -4, right: -8,
              minWidth: 16, height: 16, padding: '0 4px',
              background: 'var(--warning)', color: '#0a0d14',
              borderRadius: 999, fontSize: 9, fontWeight: 700,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>{t.badge}</div>}
          </div>
          {t.label}
        </div>
      ))}
    </div>
  );
};

// ───── Header (large title, status sub) ─────
const Header = ({ title, sub, leading, trailing, live, logo }) => (
  <div className="bv-header">
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
      {logo && <HelmetLogo size={28} />}
      {leading}
      <div style={{ minWidth: 0 }}>
        <div className="bv-header-title" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
        {sub && (
          <div className="bv-header-sub bv-tick">
            {live && <StatusDot status="running" ping size={6} />}
            <span>{sub}</span>
          </div>
        )}
      </div>
    </div>
    {trailing}
  </div>
);

// ───── Back header ─────
const BackHeader = ({ title, onBack, trailing }) => (
  <div style={{ display: 'flex', alignItems: 'center', padding: '52px 12px 8px', gap: 8 }}>
    <div onClick={onBack} style={{
      width: 40, height: 40, borderRadius: 12,
      background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
    }}>
      <Icon name="chevron_left" size={22} color="var(--text-secondary)" />
    </div>
    <div style={{ flex: 1, fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 20, letterSpacing: -0.02, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
    {trailing}
  </div>
);

// ───── Section heading inside scroll ─────
const SectionHead = ({ title, action }) => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 4px 12px' }}>
    <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 14, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: 0.08 }}>{title}</div>
    {action && <div style={{ fontSize: 12, color: 'var(--cyan-light)', cursor: 'pointer', fontWeight: 600 }}>{action}</div>}
  </div>
);

// ───── Activity row ─────
const ActivityRow = ({ icon, color, action, target, ago, isLast }) => (
  <div style={{
    display: 'flex', alignItems: 'center', gap: 12,
    padding: '10px 0',
    borderBottom: isLast ? 'none' : '1px solid rgba(255,255,255,0.03)',
  }}>
    <div style={{
      width: 28, height: 28, borderRadius: 9, flexShrink: 0,
      background: `${color}22`, border: `1px solid ${color}33`,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <Icon name={icon} size={15} color={color} fill={1} />
    </div>
    <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
      <span style={{ color, fontWeight: 600 }}>{action}</span>{' '}
      <span style={{ color: 'var(--text-secondary)' }}>{target}</span>
    </div>
    <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>{ago}</div>
  </div>
);

// Export to global
Object.assign(window, {
  Icon, HelmetLogo, StatusDot, GlassCard, Avatar, Pill, StatusPill,
  GradientButton, GhostButton, DangerButton, Toggle, Input, Skeleton,
  SegmentedTabs, FilterPills, MetricCard, CompanyRow, PipelineRow, RunRow,
  SparkLine, BarChart, TabBar, Header, BackHeader, SectionHead, ActivityRow,
  STATUS_TONE,
});
