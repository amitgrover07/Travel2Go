import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import api from '../services/api';
import AuthLayout, { authField, authLabel, btnPrimary } from '../components/AuthLayout';

const ForgotPassword = () => {
  const [step, setStep] = useState(1); // 1: Email, 2: Code & New Password
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const navigate = useNavigate();

  const handleSendCode = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/auth/forgot-password', { email });
      setSuccess('Verification code sent to your email');
      setStep(2);
    } catch (err) {
      setError(err.response?.data || 'Error sending verification code');
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/auth/reset-password', { email, code, newPassword });
      setSuccess('Password reset successfully! You can now log in.');
      setTimeout(() => navigate('/login'), 2000);
    } catch (err) {
      setError(err.response?.data || 'Invalid code or error resetting password');
    }
  };

  return (
    <AuthLayout
      title="Reset your password"
      subtitle={step === 1 ? 'We’ll email you a code to set a new password.' : 'Enter the code we emailed and choose a new password.'}
      footer={<Link to="/login" className="font-medium text-peacock hover:text-ink">Back to sign in</Link>}
    >
      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{String(error)}</div>
      )}
      {success && (
        <div className="mb-4 rounded-lg border border-peacock/30 bg-peacock/10 px-4 py-3 text-sm text-peacock">{success}</div>
      )}

      {/* Two-step progress */}
      <div className="mb-6 flex items-center gap-2 text-xs text-muted">
        <span className={step === 1 ? 'text-ink font-medium' : ''}>1. Verify email</span>
        <span className="flex-1 h-px bg-line" />
        <span className={step === 2 ? 'text-ink font-medium' : ''}>2. New password</span>
      </div>

      {step === 1 ? (
        <form className="space-y-5" onSubmit={handleSendCode}>
          <div>
            <label className={authLabel}>Email address</label>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={authField} />
          </div>
          <button type="submit" className={btnPrimary}>Send verification code</button>
        </form>
      ) : (
        <form className="space-y-5" onSubmit={handleResetPassword}>
          <div>
            <label className={authLabel}>Verification code</label>
            <input type="text" inputMode="numeric" required value={code} onChange={(e) => setCode(e.target.value)} className={authField + ' tracking-[0.3em]'} />
          </div>
          <div>
            <label className={authLabel}>New password</label>
            <input type="password" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={authField} />
            <p className="mt-1.5 text-xs text-muted">At least 8 characters.</p>
          </div>
          <button type="submit" className={btnPrimary}>Reset password</button>
        </form>
      )}
    </AuthLayout>
  );
};

export default ForgotPassword;
