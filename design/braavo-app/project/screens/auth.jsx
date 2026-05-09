// Auth screens — Splash, Login, Register, Forgot

const Splash = () => (
  <div className="bv-screen" style={{ alignItems: 'center', justifyContent: 'center' }}>
    <div style={{ position: 'absolute', inset: 0, background:
      'radial-gradient(circle at 50% 45%, rgba(26,58,255,0.25) 0%, transparent 60%)' }} />
    <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 28 }}>
      <div style={{ position: 'relative' }}>
        <div style={{
          position: 'absolute', inset: -32, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(0,209,255,0.40) 0%, rgba(26,58,255,0.20) 40%, transparent 70%)',
          filter: 'blur(20px)', animation: 'pulse-glow 3s ease-in-out infinite',
        }} />
        <HelmetLogo size={108} />
      </div>
      <div style={{ textAlign: 'center' }}>
        <div className="bv-display bv-grad-text" style={{ fontSize: 36, letterSpacing: -0.04 }}>BRAAVO</div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', letterSpacing: 0.4, textTransform: 'uppercase', marginTop: 4 }}>Autonomous Operations</div>
      </div>
      <div style={{ width: 120, height: 3, borderRadius: 999, background: 'var(--gradient-brand)',
        animation: 'gradient-shift 2s linear infinite', backgroundSize: '200% 100%' }} />
    </div>
  </div>
);

const Login = () => {
  const [email, setEmail] = useState('alex@parallel.studio');
  const [pwd, setPwd] = useState('••••••••••');
  return (
    <div className="bv-screen">
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '0 24px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: 36 }}>
          <HelmetLogo size={56} />
          <div className="bv-headline" style={{ marginTop: 18, textAlign: 'center' }}>Welcome back</div>
          <div style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 4 }}>Sign in to your command center</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Input icon="mail" value={email} onChange={setEmail} placeholder="Email" />
          <Input icon="lock" type="password" value={pwd} onChange={setPwd} placeholder="Password"
            trailing={<Icon name="visibility_off" size={18} color="var(--text-muted)" />} />
          <div style={{ textAlign: 'right', fontSize: 12, color: 'var(--cyan-light)', fontWeight: 500, padding: '4px 4px 0' }}>Forgot password?</div>
          <GradientButton full icon="arrow_forward" style={{ marginTop: 8 }}>Sign in</GradientButton>
        </div>
      </div>
      <div style={{ textAlign: 'center', padding: '0 24px 36px', fontSize: 12, color: 'var(--text-muted)' }}>
        Don't have an account? <span style={{ color: 'var(--cyan-light)', fontWeight: 600 }}>Create one</span>
      </div>
    </div>
  );
};

const Register = () => (
  <div className="bv-screen">
    <BackHeader title="Create account" />
    <div className="bv-scroll" style={{ padding: '0 20px' }}>
      <div style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 20 }}>Spin up your sentinel in under a minute.</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Input icon="person" placeholder="Full name" value="Alex Marin" onChange={()=>{}}/>
        <Input icon="domain" placeholder="Workspace name" value="Parallel Studio" onChange={()=>{}}/>
        <Input icon="mail" placeholder="Email" value="alex@parallel.studio" onChange={()=>{}}/>
        <Input icon="lock" type="password" placeholder="Password" value="••••••••" onChange={()=>{}}/>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
          <div style={{ width: 18, height: 18, borderRadius: 5, background: 'var(--cyan-tint)', border: '1px solid rgba(0,209,255,0.40)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="check" size={14} color="var(--cyan-light)" />
          </div>
          I agree to the Terms and Privacy Policy
        </div>
        <GradientButton full icon="arrow_forward" style={{ marginTop: 12 }}>Create workspace</GradientButton>
        <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--text-muted)', marginTop: 12 }}>
          Already on Braavo? <span style={{ color: 'var(--cyan-light)', fontWeight: 600 }}>Sign in</span>
        </div>
      </div>
    </div>
  </div>
);

const ForgotPassword = ({ sent = false }) => (
  <div className="bv-screen">
    <BackHeader title="Reset password" />
    <div className="bv-scroll" style={{ padding: '0 20px' }}>
      {!sent ? (
        <Fragment>
          <div style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 20, lineHeight: 1.6 }}>
            Enter the email tied to your workspace. We'll send a reset link in a few seconds.
          </div>
          <Input icon="mail" placeholder="Email" value="alex@parallel.studio" onChange={()=>{}} />
          <div style={{ height: 16 }} />
          <GradientButton full icon="send">Send reset link</GradientButton>
        </Fragment>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', padding: '40px 20px' }}>
          <div style={{
            width: 72, height: 72, borderRadius: 22,
            background: 'rgba(52,211,153,0.10)', border: '1px solid rgba(52,211,153,0.30)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 18,
            boxShadow: '0 0 32px rgba(52,211,153,0.18)',
          }}>
            <Icon name="mark_email_read" size={36} color="var(--success)" fill={1} />
          </div>
          <div className="bv-title" style={{ marginBottom: 8 }}>Check your inbox</div>
          <div style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.6, maxWidth: 280 }}>
            We sent a reset link to <span style={{ color: 'var(--cyan-light)' }}>alex@parallel.studio</span>. It expires in 30 minutes.
          </div>
          <div style={{ height: 24 }} />
          <GhostButton icon="refresh">Resend link</GhostButton>
        </div>
      )}
    </div>
  </div>
);

Object.assign(window, { Splash, Login, Register, ForgotPassword });
