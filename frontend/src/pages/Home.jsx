import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Clock, ShieldCheck, FileText, BadgeIndianRupee } from 'lucide-react';
import api from '../services/api';
import heroImg from '../assets/hero.png';
import { formatCurrency, numberToWords } from '../utils/formatUtils';
import { HomeSkeleton } from '../components/SkeletonLoader';

const stripHtml = (html) => {
  if (!html) return "";
  // First clean any &nbsp; or literal non-breaking/zero-width spaces
  const cleaned = html.replace(/&nbsp;/gi, ' ').replace(/[ ​-‍﻿ ]/g, ' ');
  const doc = new DOMParser().parseFromString(cleaned, 'text/html');
  return doc.body.textContent || "";
};

const getTokenPayload = () => {
  const token = localStorage.getItem('token');
  if (!token) return null;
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

// User-facing region names kept separate from the stored packageType values.
const REGION_LABELS = { Domestic: 'Within India', International: 'International', Custom: 'Custom' };

const priceLabel = (pricing) => {
  const cur = pricing?.currency || 'INR';
  const amount = formatCurrency(pricing?.finalPrice);
  if (!amount) return '';
  return cur === 'INR' ? `₹${amount}` : `${cur} ${amount}`;
};

const Home = () => {
  const [packages, setPackages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('Domestic');
  const userProfile = getTokenPayload();
  const isAdmin = userProfile && userProfile.role === 'ADMIN';

  useEffect(() => {
    const fetchAllData = async () => {
      try {
        setLoading(true);

        const [regRes, custRes] = await Promise.allSettled([
          api.get('/packages'),
          isAdmin ? api.get('/custom-packages/all') : Promise.resolve({ data: [] })
        ]);

        if (regRes.status === 'rejected') {
          console.error('Error fetching regular packages:', regRes.reason);
        }
        if (custRes.status === 'rejected') {
          console.error('Error fetching custom packages:', custRes.reason);
        }

        const regularPkgs = regRes.status === 'fulfilled' ? regRes.value.data : [];
        const customPkgs = (custRes.status === 'fulfilled' && custRes.value && custRes.value.data) ? custRes.value.data : [];

        // Ensure custom packages have the correct type for filtering
        const processedCustom = Array.isArray(customPkgs)
          ? customPkgs.map(p => ({ ...p, packageType: 'Custom' }))
          : [];

        setPackages([...regularPkgs, ...processedCustom]);
      } catch (error) {
        console.error('Critical error fetching data:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchAllData();
  }, [isAdmin]);

  const regionOf = (pkg) => pkg.packageType || 'Domestic';
  const countFor = (region) => packages.filter(p => regionOf(p) === region).length;
  const filteredPackages = packages.filter(pkg => regionOf(pkg) === activeTab);
  const tabs = ['Domestic', 'International', ...(isAdmin ? ['Custom'] : [])];

  if (loading) {
    return <HomeSkeleton />;
  }

  return (
    <div className="flex-grow">
      {/* ── Hero: editorial, left-aligned, grounded in what the product promises ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-10 lg:pt-16">
        <div className="grid lg:grid-cols-[1.05fr_0.95fr] gap-10 lg:gap-14 items-center">
          <div>
            <h1 className="font-display text-ink font-medium leading-[1.04] text-[2.6rem] sm:text-6xl lg:text-[4.1rem]">
              Every holiday,
              <br />planned down to
              <br />the last rupee.
            </h1>
            <p className="mt-6 max-w-xl text-lg text-ink-soft leading-relaxed">
              Curated trips across India and beyond. The price you see is the price
              you pay — with a proper GST invoice, and your money back on time if
              plans change.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm text-muted">
              <span className="inline-flex items-center gap-2">
                <BadgeIndianRupee className="h-4 w-4 text-marigold" /> Fixed, all-in pricing
              </span>
              <span className="inline-flex items-center gap-2">
                <FileText className="h-4 w-4 text-marigold" /> GST invoice on every booking
              </span>
              <span className="inline-flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-peacock" /> Refund promise, tracked
              </span>
            </div>
          </div>

          {/* Postcard-framed hero image — the one place that carries emphasis. */}
          <div className="relative">
            <div className="h-1.5 w-24 bg-marigold rounded-full mb-3 ml-1" />
            <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_24px_60px_-28px_rgba(23,40,63,0.45)]">
              <img
                src="https://images.unsplash.com/photo-1524492412937-b28074a5d7da?ixlib=rb-4.0.3&auto=format&fit=crop&w=1100&q=80"
                onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = heroImg; }}
                alt="A curated Travel2Go holiday"
                className="w-full h-[320px] lg:h-[420px] object-cover"
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── Browse ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-20">
        {/* Region filter as an editorial underline bar, not a pill in a grey box */}
        <div className="flex flex-wrap gap-6 sm:gap-8 border-b border-line mb-10">
          {tabs.map((tab) => {
            const active = activeTab === tab;
            return (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`relative -mb-px pb-3 text-base sm:text-lg transition-colors ${
                  active
                    ? 'text-ink font-medium border-b-2 border-marigold'
                    : 'text-muted hover:text-ink border-b-2 border-transparent'
                }`}
              >
                {REGION_LABELS[tab]}
                <span className="ml-2 align-middle text-xs text-muted">{countFor(tab)}</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-y-10 gap-x-6 sm:grid-cols-2 lg:grid-cols-3 xl:gap-x-8">
          {filteredPackages.length > 0 ? (
            filteredPackages.map((pkg) => (
              <Link
                key={pkg.id}
                to={`/packages/${pkg.id}`}
                className="group flex flex-col rounded-xl border border-line bg-surface overflow-hidden transition-colors duration-200 hover:border-ink focus-visible:border-ink"
              >
                {/* Image — only the image moves on hover, nothing else */}
                <div className="relative overflow-hidden h-[200px] flex-shrink-0">
                  <div className="absolute top-3 left-3 z-10">
                    <span className="bg-paper/90 backdrop-blur-sm text-ink text-[11px] font-medium px-2.5 py-1 rounded-full">
                      {REGION_LABELS[regionOf(pkg)] || regionOf(pkg)}
                    </span>
                  </div>
                  {pkg.packageCode && (
                    <div className="absolute top-3 right-3 z-10">
                      <span className="bg-ink/70 backdrop-blur-sm text-paper text-[11px] font-medium px-2.5 py-1 rounded-full">
                        {pkg.packageCode}
                      </span>
                    </div>
                  )}
                  <img
                    src={pkg.media?.thumbnailUrl || 'https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?ixlib=rb-4.0.3&auto=format&fit=crop&w=800&q=80'}
                    alt={pkg.media?.altText || pkg.title}
                    className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.05] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                  />
                </div>

                {/* Body */}
                <div className="flex flex-col flex-1 p-5">
                  <div className="flex items-center justify-between mb-2 text-xs">
                    <span className="flex items-center text-ink-soft min-w-0">
                      <MapPin className="h-3.5 w-3.5 mr-1 text-peacock flex-shrink-0" />
                      <span className="truncate">{pkg.destination}</span>
                    </span>
                    <span className="flex items-center text-muted flex-shrink-0 ml-2">
                      <Clock className="h-3.5 w-3.5 mr-1" />
                      {pkg.duration?.days}D / {pkg.duration?.nights}N
                    </span>
                  </div>

                  <h3
                    className="font-display text-xl font-medium text-ink leading-snug mb-2 transition-colors group-hover:text-peacock"
                    style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', minHeight: '2.8em' }}
                  >
                    {pkg.title}
                  </h3>

                  <p
                    className="text-muted text-sm leading-relaxed"
                    style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', minHeight: '3em' }}
                  >
                    {stripHtml(pkg.overview)}
                  </p>

                  <div className="mt-auto pt-4 border-t border-line flex items-end justify-between">
                    <div>
                      <div className="text-xl font-semibold text-ink tracking-tight">
                        {priceLabel(pkg.pricing)}
                      </div>
                      <div className="text-[11px] text-muted italic mt-0.5">
                        {numberToWords(pkg.pricing?.finalPrice)}
                      </div>
                    </div>
                    <span className="text-sm font-medium text-peacock group-hover:text-ink transition-colors">
                      View itinerary
                    </span>
                  </div>
                </div>
              </Link>
            ))
          ) : (
            <div className="col-span-full text-center py-20 rounded-xl border border-dashed border-line">
              <p className="text-ink font-medium">No trips are live in this region yet.</p>
              <p className="text-muted mt-1">
                New itineraries go up most weeks.{' '}
                <Link to="/trust" className="text-peacock hover:text-ink underline underline-offset-2">Join the waitlist</Link>{' '}
                and we'll tell you first.
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};

export default Home;
