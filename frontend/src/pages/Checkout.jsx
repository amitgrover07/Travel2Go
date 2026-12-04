import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Train, Plane, Hotel, Car, Check, ShieldCheck, Loader2 } from 'lucide-react';
import MainLayout from '../components/MainLayout';
import { formatCurrency } from '../utils/formatUtils';
import { createTrip, addLeg, bookLeg, createPaymentOrder, getPaymentStatus } from '../services/api';

const LEG_TYPES = ['RAIL', 'FLIGHT', 'HOTEL', 'CAB'];
const LEG_ICON = { RAIL: Train, FLIGHT: Plane, HOTEL: Hotel, CAB: Car };

const btnPrimary = 'w-full inline-flex justify-center items-center rounded-full bg-ink text-paper px-4 py-2.5 text-sm font-medium transition-colors hover:bg-ink-soft disabled:opacity-60';

const decodeJwtPayload = (token) => {
  try {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      window
        .atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload);
  } catch (e) {
    return null;
  }
};

const loadRazorpayScript = () =>
  new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });

const STEP = {
  BUILD: 'BUILD',
  CONTACT: 'CONTACT',
  PROCESSING: 'PROCESSING',
  CONFIRMED: 'CONFIRMED',
  FAILED: 'FAILED',
};

const Checkout = () => {
  const navigate = useNavigate();
  const [step, setStep] = useState(STEP.BUILD);
  const [legType, setLegType] = useState(LEG_TYPES[0]);
  const [pricePaise, setPricePaise] = useState(150000);
  const [email, setEmail] = useState(() => {
    const token = localStorage.getItem('token');
    const payload = token ? decodeJwtPayload(token) : null;
    return payload && payload.sub && payload.sub.includes('@') ? payload.sub : '';
  });
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [tripId, setTripId] = useState(null);
  const [legId, setLegId] = useState(null);

  const handleBuildLeg = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const trip = await createTrip({
        title: `${legType} booking`,
        travellerIds: [],
        origin: 'N/A',
        destination: 'N/A',
      });
      const leg = await addLeg(trip.id, {
        type: legType,
        pricePaise: Number(pricePaise),
        startAt: new Date().toISOString(),
        endAt: new Date().toISOString(),
        metadata: {},
      });
      setTripId(trip.id);
      setLegId(leg.id);
      setStep(STEP.CONTACT);
    } catch (err) {
      setError('Could not create your trip/leg. Please try again.');
    }
  };

  const pollPaymentStatus = (bookingRef, attemptsLeft) => {
    if (attemptsLeft <= 0) {
      setStep(STEP.FAILED);
      setError('Still processing - please check back shortly.');
      return;
    }
    getPaymentStatus(bookingRef)
      .then((payment) => {
        if (payment.status === 'CAPTURED') {
          setStep(STEP.CONFIRMED);
        } else if (payment.status === 'FAILED') {
          setStep(STEP.FAILED);
          setError('Payment failed. Please try again.');
        } else {
          setTimeout(() => pollPaymentStatus(bookingRef, attemptsLeft - 1), 3000);
        }
      })
      .catch(() => {
        setTimeout(() => pollPaymentStatus(bookingRef, attemptsLeft - 1), 3000);
      });
  };

  const handleContactSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setStep(STEP.PROCESSING);
    try {
      const booked = await bookLeg(tripId, legId, { email, phone });
      const payment = await createPaymentOrder({
        bookingRef: booked.id,
        amountPaise: booked.pricePaise,
        method: 'razorpay',
        quoteToken: booked.quoteToken,
      });

      const scriptLoaded = await loadRazorpayScript();
      if (!scriptLoaded) {
        setStep(STEP.FAILED);
        setError('Could not load the payment provider. Please try again.');
        return;
      }

      const razorpay = new window.Razorpay({
        key: import.meta.env.VITE_RAZORPAY_KEY_ID,
        order_id: payment.providerRef,
        amount: payment.amountPaise,
        currency: 'INR',
        name: 'Travel2Go',
        handler: () => {
          // Do NOT trust this callback - it only means the modal closed
          // successfully client-side. The real answer is the webhook,
          // surfaced via the status poll below.
        },
        modal: {
          ondismiss: () => {
            pollPaymentStatus(booked.id, 30);
          },
        },
      });
      razorpay.on('payment.failed', () => {
        pollPaymentStatus(booked.id, 30);
      });
      razorpay.open();
      pollPaymentStatus(booked.id, 30);
    } catch (err) {
      setStep(STEP.FAILED);
      if (err.response && err.response.status === 402) {
        setError('Your quote expired. Please start again.');
      } else if (err.response && err.response.status === 409) {
        setError('This leg is already claimed by another user.');
      } else {
        setError('Something went wrong while booking. Please try again.');
      }
    }
  };

  const rupees = formatCurrency(Number(pricePaise || 0) / 100);
  const steps = [
    { key: STEP.BUILD, label: 'Choose' },
    { key: STEP.CONTACT, label: 'Details' },
    { key: STEP.CONFIRMED, label: 'Confirmed' },
  ];
  const activeIndex = step === STEP.CONFIRMED ? 2 : step === STEP.BUILD ? 0 : 1;

  return (
    <MainLayout>
      <div className="max-w-xl mx-auto py-12 px-4 sm:px-6">
        <h1 className="font-display text-3xl font-medium text-ink mb-1">Book your leg</h1>
        <p className="text-muted mb-8">Pay securely via Razorpay. We confirm only once the payment clears.</p>

        {/* Stepper */}
        <div className="flex items-center mb-8">
          {steps.map((s, i) => (
            <React.Fragment key={s.key}>
              <div className="flex items-center gap-2">
                <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-medium ${i <= activeIndex ? 'bg-ink text-paper' : 'bg-line text-muted'}`}>
                  {i < activeIndex ? <Check className="h-4 w-4" /> : i + 1}
                </span>
                <span className={`text-sm ${i <= activeIndex ? 'text-ink font-medium' : 'text-muted'}`}>{s.label}</span>
              </div>
              {i < steps.length - 1 && <span className={`flex-1 mx-3 h-px ${i < activeIndex ? 'bg-ink' : 'bg-line'}`} />}
            </React.Fragment>
          ))}
        </div>

        {error && (
          <div className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
        )}

        <div className="rounded-2xl border border-line bg-surface p-6 sm:p-8">
          {step === STEP.BUILD && (
            <form className="space-y-6" onSubmit={handleBuildLeg}>
              <div>
                <label className="block text-sm font-medium text-ink mb-2">What are you booking?</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {LEG_TYPES.map((t) => {
                    const Icon = LEG_ICON[t];
                    const active = legType === t;
                    return (
                      <button
                        type="button"
                        key={t}
                        onClick={() => setLegType(t)}
                        className={`flex flex-col items-center gap-1.5 rounded-xl border px-3 py-3 text-sm transition-colors ${active ? 'border-ink bg-ink/5 text-ink font-medium' : 'border-line text-muted hover:border-ink/40'}`}
                      >
                        <Icon className={`h-5 w-5 ${active ? 'text-marigold' : ''}`} />
                        {t.charAt(0) + t.slice(1).toLowerCase()}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-ink mb-1.5">Amount (in paise)</label>
                <input type="number" required min="1" value={pricePaise} onChange={(e) => setPricePaise(e.target.value)} className="block w-full px-3.5 py-2.5 rounded-lg bg-surface text-ink sm:text-sm" />
                <p className="mt-1.5 text-sm text-muted">That&rsquo;s <span className="font-medium text-ink">&#8377;{rupees}</span> — the full, all-in price.</p>
              </div>
              <button type="submit" className={btnPrimary}>Continue to details</button>
            </form>
          )}

          {step === STEP.CONTACT && (
            <form className="space-y-6" onSubmit={handleContactSubmit}>
              <div className="flex items-center justify-between rounded-xl bg-paper px-4 py-3">
                <span className="text-sm text-muted">{legType.charAt(0) + legType.slice(1).toLowerCase()} booking</span>
                <span className="font-display text-xl font-medium text-ink">&#8377;{rupees}</span>
              </div>
              <div>
                <label className="block text-sm font-medium text-ink mb-1.5">Email</label>
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="block w-full px-3.5 py-2.5 rounded-lg bg-surface text-ink sm:text-sm" />
              </div>
              <div>
                <label className="block text-sm font-medium text-ink mb-1.5">Phone</label>
                <input type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} className="block w-full px-3.5 py-2.5 rounded-lg bg-surface text-ink sm:text-sm" />
              </div>
              <button type="submit" className={btnPrimary}>Pay &#8377;{rupees}</button>
              <p className="flex items-center justify-center gap-1.5 text-xs text-muted">
                <ShieldCheck className="h-4 w-4 text-peacock" /> Secured by Razorpay. Your GST invoice follows by email.
              </p>
            </form>
          )}

          {step === STEP.PROCESSING && (
            <div className="text-center py-10">
              <Loader2 className="mx-auto h-8 w-8 text-marigold animate-spin motion-reduce:animate-none" />
              <p className="mt-4 text-ink font-medium">Confirming your payment</p>
              <p className="mt-1 text-sm text-muted">We wait for the bank to confirm — this is the real status, not just the popup.</p>
            </div>
          )}

          {step === STEP.CONFIRMED && (
            <div className="text-center py-10">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-peacock/10">
                <Check className="h-6 w-6 text-peacock" />
              </span>
              <p className="mt-4 font-display text-2xl font-medium text-ink">Booking confirmed</p>
              <p className="mt-1 text-sm text-muted">A GST invoice is on its way to {email || 'your email'}.</p>
              <button onClick={() => navigate('/')} className="mt-6 text-peacock hover:text-ink font-medium underline underline-offset-2">Back to trips</button>
            </div>
          )}

          {step === STEP.FAILED && (
            <div className="text-center py-10">
              <p className="font-display text-xl font-medium text-ink">That didn&rsquo;t go through</p>
              <p className="mt-1 text-sm text-muted">{error || 'No charge was made. You can try again.'}</p>
              <button onClick={() => setStep(STEP.CONTACT)} className={btnPrimary + ' mt-6 w-auto px-6'}>Try again</button>
            </div>
          )}
        </div>
      </div>
    </MainLayout>
  );
};

export default Checkout;
