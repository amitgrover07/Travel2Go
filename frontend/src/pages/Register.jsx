import React, { useState } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import api from '../services/api';
import AuthLayout, { authField, authLabel, btnPrimary } from '../components/AuthLayout';

const Register = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const navigate = useNavigate();
  const location = useLocation();

  const handleRegister = async (e) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    try {
      await api.post('/auth/register', { email, password });
      setSuccess('Registration successful! You can now log in.');
      setTimeout(() => navigate('/login', { state: location.state }), 2000);
    } catch (err) {
      setError(err.response?.data || 'An error occurred during registration');
    }
  };

  return (
    <AuthLayout
      title="Create your account"
      subtitle="One account for booking, invoices, and tracking any refund."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" state={location.state} className="font-medium text-peacock hover:text-ink">
            Sign in
          </Link>
        </>
      }
    >
      <form className="space-y-5" onSubmit={handleRegister}>
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{String(error)}</div>
        )}
        {success && (
          <div className="rounded-lg border border-peacock/30 bg-peacock/10 px-4 py-3 text-sm text-peacock">{success}</div>
        )}

        <div>
          <label className={authLabel}>Email address</label>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={authField} />
        </div>
        <div>
          <label className={authLabel}>Password</label>
          <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} className={authField} />
          <p className="mt-1.5 text-xs text-muted">At least 8 characters.</p>
        </div>
        <div>
          <label className={authLabel}>Confirm password</label>
          <input type="password" required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className={authField} />
        </div>
        <button type="submit" className={btnPrimary}>Create account</button>
      </form>
    </AuthLayout>
  );
};

export default Register;
