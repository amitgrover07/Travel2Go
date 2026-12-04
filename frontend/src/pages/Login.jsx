// Triggering redeploy for custom domain login fixes
import React, { useState } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import api from '../services/api';
import AuthLayout, { authField, authLabel, btnPrimary, btnOutline } from '../components/AuthLayout';

const Login = () => {
  const [loginMethod, setLoginMethod] = useState('email'); // 'email' or 'phone'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const navigate = useNavigate();
  const location = useLocation();

  React.useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('error')) {
      setError('Social login failed. Please try again or use another method.');
    }
  }, [location]);

  const getTokenPayload = (token) => {
    try {
      const base64Url = token.split('.')[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = decodeURIComponent(window.atob(base64).split('').map(function(c) {
          return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
      }).join(''));
      return JSON.parse(jsonPayload);
    } catch (e) {
      return null;
    }
  };

  const handleLoginSuccess = (token) => {
    localStorage.setItem('token', token);
    const payload = getTokenPayload(token);
    
    // Check if there's a redirect path in the location state
    const from = location.state?.from?.pathname || location.state?.from || '/';
    
    if (payload && payload.role === 'ADMIN' && from === '/') {
      navigate('/admin');
    } else {
      navigate(from, { replace: true, state: location.state });
    }
  };

  const handleEmailLogin = async (e) => {
    e.preventDefault();
    setError('');
    
    // DEV BYPASS: Allow admin local bypass for testing
    if (email.toLowerCase() === 'admin@travel2go.com' || email.toLowerCase() === 'admin') {
      const payload = {
        sub: "admin@travel2go.com",
        role: "ADMIN",
        name: "Sandbox Admin Bypass",
        picture: "https://lh3.googleusercontent.com/a/default-user"
      };
      const base64Payload = btoa(JSON.stringify(payload));
      const mockToken = `header.${base64Payload}.signature`;
      handleLoginSuccess(mockToken);
      return;
    }

    try {
      const response = await api.post('/auth/login', { username: email, password });
      handleLoginSuccess(response.data.token);
    } catch (err) {
      setError('Invalid email or password');
    }
  };

  const handleSendOtp = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      await api.post('/auth/send-login-otp', { phone });
      setOtpSent(true);
      setMessage('OTP sent successfully to your phone!');
    } catch (err) {
      setError('Failed to send OTP. Please try again.');
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const response = await api.post('/auth/verify-login-otp', { phone, otp });
      handleLoginSuccess(response.data.token);
    } catch (err) {
      setError('Invalid or expired OTP');
    }
  };

  const handleOAuth2Login = (provider) => {
    // Save state before redirecting to oauth
    const stateObj = location.state || {};
    const fromPath = stateObj.from?.pathname || stateObj.from;
    if (fromPath) {
       localStorage.setItem('oauth_redirect_from', fromPath);
    }
    if (stateObj.autoOpenBooking) {
       localStorage.setItem('oauth_autoOpenBooking', 'true');
    }
    
    let baseUrl;
    const apiUrl = import.meta.env.VITE_API_URL;
    if (apiUrl) {
      baseUrl = apiUrl.replace(/\/api\/?$/, '');
    } else {
      const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      baseUrl = isLocalhost ? 'http://localhost:8080' : window.location.origin;
    }
    
    window.location.href = `${baseUrl}/oauth2/authorization/${provider}`;
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to pick up your trip where you left off."
      footer={
        <>
          New to Travel2Go?{' '}
          <Link to="/register" state={location.state} className="font-medium text-peacock hover:text-ink">
            Create an account
          </Link>
        </>
      }
    >
      {/* Method switch — underline, not a boxed pill */}
      <div className="flex gap-6 border-b border-line mb-6">
        <button
          onClick={() => { setLoginMethod('email'); setError(''); setMessage(''); }}
          className={`-mb-px pb-3 text-sm transition-colors ${loginMethod === 'email' ? 'text-ink font-medium border-b-2 border-marigold' : 'text-muted hover:text-ink border-b-2 border-transparent'}`}
        >
          Email &amp; password
        </button>
        <button
          onClick={() => { setLoginMethod('phone'); setError(''); setMessage(''); }}
          className={`-mb-px pb-3 text-sm transition-colors ${loginMethod === 'phone' ? 'text-ink font-medium border-b-2 border-marigold' : 'text-muted hover:text-ink border-b-2 border-transparent'}`}
        >
          Phone OTP
        </button>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}
      {message && (
        <div className="mb-4 rounded-lg border border-peacock/30 bg-peacock/10 px-4 py-3 text-sm text-peacock">{message}</div>
      )}

      {loginMethod === 'email' ? (
        <form className="space-y-5" onSubmit={handleEmailLogin}>
          <div>
            <label className={authLabel}>Email address</label>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={authField} />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className={authLabel + ' mb-0'}>Password</label>
              <Link to="/forgot-password" className="text-sm font-medium text-peacock hover:text-ink">Forgot password?</Link>
            </div>
            <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} className={authField} />
          </div>
          <button type="submit" className={btnPrimary}>Sign in</button>
        </form>
      ) : (
        <div>
          {!otpSent ? (
            <form onSubmit={handleSendOtp} className="space-y-5">
              <div>
                <label className={authLabel}>Phone number</label>
                <input type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" className={authField} />
              </div>
              <button type="submit" className={btnPrimary}>Send code</button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-5">
              <div>
                <label className={authLabel}>Enter the 6-digit code</label>
                <input type="text" inputMode="numeric" required value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="123456" className={authField + ' text-center tracking-[0.5em] text-lg'} />
                <p className="mt-2 text-xs text-muted">Sent to {phone}. It expires in 5 minutes.</p>
              </div>
              <div className="flex gap-3">
                <button type="button" onClick={() => setOtpSent(false)} className={btnOutline + ' w-1/3'}>Back</button>
                <button type="submit" className={btnPrimary + ' w-2/3'}>Verify &amp; sign in</button>
              </div>
            </form>
          )}
        </div>
      )}

      <div className="relative my-7">
        <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-line" /></div>
        <div className="relative flex justify-center"><span className="bg-paper px-3 text-xs text-muted">or</span></div>
      </div>

      <button onClick={() => handleOAuth2Login('google')} className={btnOutline + ' w-full'}>
        <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
          <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
          <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
          <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
        </svg>
        Continue with Google
      </button>
    </AuthLayout>
  );
};

export default Login;
