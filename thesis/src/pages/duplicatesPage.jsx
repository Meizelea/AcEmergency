import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  RefreshCw, AlertTriangle, ShieldCheck, MapPin, Clock, CheckCircle2, XCircle, RotateCcw,
  Eye, X, Tag, Loader2, Video, Image as ImageIcon
} from 'lucide-react';
import AdminLayout from '../components/header';

const targetHostname = window.location.hostname || '127.0.0.1';
const API_BASE_URL = 'https://api.aksyon.online';
//const API_BASE_URL = `http://${targetHostname}:8000`;

// Backend endpoints (reports/urls.py)
//   GET   /api/reports/admin/potential-duplicates/        -> list of ALL pairs (pending, confirmed, dismissed)
//   PATCH /api/reports/admin/potential-duplicates/<id>/   -> body: { status: "confirmed" | "dismissed" }
const DUPLICATES_URL = '/api/reports/admin/potential-duplicates/';

const CACHE_KEY_DUPLICATES = 'cache_duplicates_reports_v5';
const MAX_PAGES = 25; // safety limit when following paginated responses

const STATUS_CHIP = {
  pending: 'bg-red-100 text-red-700',
  ongoing: 'bg-sky-100 text-sky-700',
  resolved: 'bg-green-100 text-green-700',
  dismissed: 'bg-gray-200 text-gray-600'
};

const capitalize = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
const prettify = (v) => capitalize(String(v || '').replace(/_/g, ' '));

const CATEGORY_MAP = {
  road_accident: 'Road Accident',
  fire: 'Fire',
  natural_hazard: 'Flooding and Natural Hazards',
  flooding_and_natural_hazards: 'Flooding and Natural Hazards',
  medical_emergency: 'Medical Emergency',
  infrastructure_hazard: 'Infrastructure Hazard',
  public_safety: 'Public Safety Incident',
  other: 'Other'
};
const categoryName = (c) => (c ? CATEGORY_MAP[String(c).toLowerCase()] || prettify(c) : 'N/A');

const formatDateTime = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  return isNaN(d.getTime())
    ? String(v)
    : d.toLocaleString('en-US', { month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
};

const DetailRow = ({ label, children, last = false }) => (
  <div className={`flex justify-between gap-4 py-1.5 ${last ? '' : 'border-b border-gray-200/60'}`}>
    <span className="font-bold uppercase text-gray-400">{label}</span>
    <span className="font-bold text-gray-800 text-right">{children}</span>
  </div>
);

const readCachedPairs = () => {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY_DUPLICATES);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

// Tries "Token" auth first, then "Bearer" (only retries on 401).
async function authFetch(url, token, options = {}) {
  const cleanToken = String(token || '').replace(/^(Token|Bearer)\s+/i, '').trim();
  if (!cleanToken) return null;

  let lastResponse = null;
  for (const prefix of ['Token', 'Bearer']) {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `${prefix} ${cleanToken}`,
        ...(options.headers || {})
      }
    });
    if (res.status !== 401) return res;
    lastResponse = res;
  }
  return lastResponse;
}

export default function DuplicatesPage() {
  const navigate = useNavigate();
  const token = localStorage.getItem('ac_token');

  // ALL pairs from the backend. The tabs below split them into Pending / Reviewed.
  const [pairs, setPairs] = useState(readCachedPairs);
  // Only show the full-page spinner when nothing has ever been cached (an empty cached list is still a valid cache)
  const [isLoading, setIsLoading] = useState(() => sessionStorage.getItem(CACHE_KEY_DUPLICATES) === null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState(new Date());
  const [activeTab, setActiveTab] = useState('pending'); // 'pending' | 'reviewed'
  const [busyIds, setBusyIds] = useState([]); // pair ids with a request in flight
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [inspect, setInspect] = useState(null); // { base, detail, videoUrl, loading, error }
  const inspectIdRef = useRef(null);

  const pendingPairs = pairs.filter((p) => p.status === 'pending');
  const reviewedPairs = pairs.filter((p) => p.status !== 'pending');
  const visiblePairs = activeTab === 'pending' ? pendingPairs : reviewedPairs;

  const savePairsToCache = (list) => {
    try {
      sessionStorage.setItem(CACHE_KEY_DUPLICATES, JSON.stringify(list));
    } catch {
      /* storage unavailable - ignore */
    }
  };

  // LOAD SAVED POTENTIAL DUPLICATES (detected by the backend when each report is created)
  const fetchDuplicates = useCallback(async (isManual = false) => {
    if (!token) return;

    if (isManual) setIsRefreshing(true);
    else if (sessionStorage.getItem(CACHE_KEY_DUPLICATES) === null) setIsLoading(true);

    try {
      // 50 pairs per request (the backend maximum) instead of the default 10: 5x fewer requests
      let url = `${API_BASE_URL}${DUPLICATES_URL}?page_size=50`;
      const all = [];
      let failed = null;

      // The backend may paginate. Follow every page so no pair is missed.
      for (let page = 0; url && page < MAX_PAGES; page++) {
        const res = await authFetch(url, token);

        if (!res) {
          failed = { status: 'no response', body: {} };
          break;
        }

        if (!res.ok) {
          failed = { status: res.status, body: await res.json().catch(() => ({})) };
          break;
        }

        const data = await res.json();

        if (Array.isArray(data)) {
          all.push(...data);
          url = null;
        } else {
          all.push(...(data.results || []));
          if (data.next) {
            // Rebuild the "next" link on API_BASE_URL to avoid http/https host mismatches.
            const next = new URL(data.next, API_BASE_URL);
            url = `${API_BASE_URL}${next.pathname}${next.search}`;
          } else {
            url = null;
          }
        }
      }

      if (failed) {
        setError(
          failed.body.detail ||
          (Number(failed.status) >= 500
            ? `The server had an error while loading potential duplicates (HTTP ${failed.status}). Check the backend logs for this endpoint.`
            : `Failed to load potential duplicates (${failed.status}).`)
        );
      } else {
        // Normalize the status text so a value typed by hand in the database ("Pending ") still matches.
        const normalized = all.map((p) => ({
          ...p,
          status: String(p.status || '').trim().toLowerCase()
        }));

        setPairs(normalized);
        setError('');
        setLastRefreshed(new Date());
        savePairsToCache(normalized);
      }
    } catch (err) {
      console.warn('Failed to fetch potential duplicates:', err);
      setError('Could not reach the server.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [token]);

  // LOAD ONCE ON MOUNT (no auto-refresh; use the "Refresh List" button to reload)
  useEffect(() => {
    if (!token) {
      navigate('/login');
      return;
    }
    fetchDuplicates(false);
  }, [token, navigate, fetchDuplicates]);

  // action: 'dismissed'  -> not a duplicate, both reports stay untouched
  //         'confirmed'  -> confirmed duplicate; the backend resolves the later report and notifies its owner
  const handleResolveDuplicate = async (dup, action) => {
    if (busyIds.includes(dup.id)) return;

    const original = dup.potential_duplicate || {};
    const later = dup.report || {};

    if (action === 'confirmed') {
      const ongoingNote =
        later.status === 'ongoing' ? `\n\nNote: Report #${later.id} is currently ongoing.` : '';
      const ok = window.confirm(
        `Mark Report #${later.id} as a duplicate of Report #${original.id}?\n\n` +
        `This will resolve Report #${later.id} and notify its owner.${ongoingNote}`
      );
      if (!ok) return;
    }

    setBusyIds((ids) => [...ids, dup.id]);
    setError('');
    setNotice('');

    try {
      const res = await authFetch(`${API_BASE_URL}${DUPLICATES_URL}${dup.id}/`, token, {
        method: 'PATCH',
        body: JSON.stringify({ status: action })
      });

      if (res && res.ok) {
        // Keep the pair in the list with its new status (it moves to the Reviewed tab).
        setPairs((prev) => {
          const updated = prev.map((item) =>
            item.id === dup.id
              ? {
                  ...item,
                  status: action,
                  report: action === 'confirmed' ? { ...item.report, status: 'resolved' } : item.report
                }
              : item
          );
          savePairsToCache(updated);
          return updated;
        });
        setNotice(
          action === 'confirmed'
            ? `Report #${later.id} was confirmed as a duplicate and marked resolved.`
            : action === 'pending'
              ? `The pair of Report #${original.id} and Report #${later.id} was moved back to Pending.`
              : `Report #${later.id} was kept as a separate report (not a duplicate).`
        );
      } else {
        const body = res ? await res.json().catch(() => ({})) : {};
        const message =
          body.detail ||
          (Array.isArray(body.status) ? body.status[0] : '') ||
          `Could not update this duplicate (${res ? res.status : 'no response'}).`;
        setError(message);
      }
    } catch (err) {
      console.warn('Failed to update potential duplicate:', err);
      setError('Could not reach the server.');
    } finally {
      setBusyIds((ids) => ids.filter((id) => id !== dup.id));
    }
  };

  // The pairs already contain the full reports (not just ids). Opening one also loads the detail endpoint,
  // which adds the resident (username, email, contact) and the signed media URLs.
  const openInspect = async (report) => {
    const id = report?.id;
    if (!id) return;
    inspectIdRef.current = id;
    setInspect({ base: report, detail: null, videoUrl: null, loading: true, error: '' });

    const patch = (changes) =>
      setInspect((prev) => (prev && prev.base.id === id ? { ...prev, ...changes } : prev));

    try {
      const res = await authFetch(`${API_BASE_URL}/api/reports/admin/${id}/`, token);
      if (inspectIdRef.current !== id) return;

      if (res && res.ok) {
        const detail = await res.json();
        if (inspectIdRef.current !== id) return;
        patch({ detail, loading: false });

        if (detail.video_thumbnail_url) {
          const vr = await authFetch(`${API_BASE_URL}/api/reports/admin/${id}/video-url/`, token);
          if (vr && vr.ok && inspectIdRef.current === id) {
            const v = await vr.json();
            if (v.video_url) patch({ videoUrl: v.video_url });
          }
        }
      } else {
        patch({ loading: false, error: `Could not load full report details (HTTP ${res ? res.status : 'no response'}).` });
      }
    } catch (err) {
      console.warn('Failed to load report details:', err);
      if (inspectIdRef.current === id) patch({ loading: false, error: 'Could not load full report details.' });
    }
  };

  const closeInspect = () => {
    inspectIdRef.current = null;
    setInspect(null);
  };

  if (!token) {
    return <div className="min-h-screen bg-[#1a1a1a] flex items-center justify-center text-gray-400 font-bold">Redirecting...</div>;
  }

  return (
    <AdminLayout>
      <div className="p-4 sm:p-6 lg:p-8 h-full overflow-y-auto bg-[#f0f0f0] flex flex-col">

        {/* PAGE HEADER */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-5 shrink-0">
          <div className="flex items-center gap-3">
            <AlertTriangle className="text-[#b32d2d]" size={24} />
            <h1 className="font-black text-xl sm:text-2xl text-gray-900">Potential Duplicate Reports</h1>
          </div>
          <span className="text-xs sm:text-sm text-gray-900 font-black">
            {pendingPairs.length} Pending {pendingPairs.length === 1 ? 'Duplicate' : 'Duplicates'}
          </span>
        </div>

        {/* CONTROLS: tabs on the left, Refresh on the far right */}
        <div className="flex flex-wrap items-center gap-2.5 mb-6 shrink-0">
          {[
            { key: 'pending', label: 'Pending', count: pendingPairs.length },
            { key: 'reviewed', label: 'Reviewed', count: reviewedPairs.length }
          ].map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border shadow-xs ${
                activeTab === tab.key
                  ? 'bg-gray-900 text-white border-gray-900'
                  : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
              }`}
            >
              {tab.label}
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                  activeTab === tab.key ? 'bg-white/20 text-white' : 'bg-gray-100 text-gray-500'
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}

          <button
            type="button"
            onClick={() => {
              setNotice('');
              fetchDuplicates(true);
            }}
            disabled={isRefreshing}
            title={`Last refreshed ${lastRefreshed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`}
            className="sm:ml-auto bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 px-3.5 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={isRefreshing ? 'animate-spin text-[#b32d2d]' : ''} />
            {isRefreshing ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {/* DUPLICATE PAIRS LIST */}
        <div className="space-y-4">

          {activeTab === 'reviewed' && (
            <p className="text-[11px] text-gray-500 font-medium">
              Pairs are marked <b>Dismissed</b> automatically when a report is moved to Ongoing or Resolved.
              You can still mark a dismissed pair as a duplicate.
            </p>
          )}

          {error && (
            <div className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-xs font-bold text-red-700">
              {error}
            </div>
          )}

          {notice && (
            <div className="px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-700">
              {notice}
            </div>
          )}

          {isLoading ? (
            <div className="flex flex-col items-center justify-center h-64 text-gray-400 font-bold text-sm">
              <RefreshCw className="w-8 h-8 animate-spin text-amber-500 mb-2" />
              Loading potential duplicates...
            </div>
          ) : visiblePairs.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 border border-gray-200 text-center max-w-md mx-auto my-12 shadow-2xs">
              <ShieldCheck className="w-12 h-12 text-emerald-500 mx-auto mb-3" />
              <h3 className="text-base font-bold text-gray-800">
                {activeTab === 'pending' ? 'No Duplicates Flagged' : 'Nothing Reviewed Yet'}
              </h3>
              <p className="text-xs text-gray-400 font-medium mt-1">
                {activeTab === 'pending'
                  ? 'There are no pending potential duplicates for your assigned barangay.'
                  : 'No potential duplicate pairs have been confirmed or dismissed yet.'}
              </p>
              {activeTab === 'pending' && reviewedPairs.length > 0 && (
                <button
                  onClick={() => setActiveTab('reviewed')}
                  className="mt-4 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-xs font-bold transition-all cursor-pointer"
                >
                  View {reviewedPairs.length} reviewed pair{reviewedPairs.length === 1 ? '' : 's'}
                </button>
              )}
            </div>
          ) : (
            visiblePairs.map((dup) => {
              // In the backend, `report` is the NEWER report that triggered the flag,
              // and `potential_duplicate` is the OLDER report it resembles.
              const primary = dup.potential_duplicate || {};   // earlier = original
              const candidate = dup.report || {};              // later = possible duplicate
              // The duplicate follows the main report's status (main resolved -> duplicate resolved)
              const candidateStatus = primary.status || candidate.status;
              const matchScorePercent = Math.round((dup.similarity_score || 0) * 100);
              const isBusy = busyIds.includes(dup.id);

              const viewButton = (rep) => (
                <button
                  onClick={() => openInspect(rep)}
                  className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-gray-100 border border-gray-300 text-gray-700 rounded-lg text-xs font-bold transition-all cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" /> View Report
                </button>
              );

              // The API does not return category_match, so it is worked out from the two reports
              const categoryMatch =
                primary.category && candidate.category
                  ? (primary.category === candidate.category ? 'Same' : 'Different')
                  : 'N/A';

              const markDuplicateButton = (
                <button
                  onClick={() => handleResolveDuplicate(dup, 'confirmed')}
                  disabled={isBusy}
                  title="Confirm duplicate: resolves the later report and notifies its owner"
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isBusy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  {isBusy ? 'Saving...' : 'Mark Duplicate'}
                </button>
              );

              const reopenButton = (
                <button
                  onClick={() => handleResolveDuplicate(dup, 'pending')}
                  disabled={isBusy}
                  title="Move this pair back to Pending for review"
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reopen
                </button>
              );

              return (
                <div key={dup.id} className="bg-white border border-gray-200 rounded-2xl p-5 shadow-2xs transition-all hover:border-gray-300">
                  
                  {/* SCORE HEADER */}
                  <div className="flex items-center justify-between border-b border-gray-100 pb-3 mb-4">
                    <div className="flex items-center gap-2">
                      <span className="px-3 py-1 bg-amber-100 border border-amber-300 text-amber-900 rounded-full text-xs font-black">
                        {matchScorePercent}% Overall Match
                      </span>
                      <span className="text-xs text-gray-400 font-bold">
                        Brgy. {primary.barangay || candidate.barangay || 'Angeles City'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {dup.status === 'pending' && (
                        <>
                          <button
                            onClick={() => handleResolveDuplicate(dup, 'dismissed')}
                            disabled={isBusy}
                            title="Not a duplicate: keep both reports as they are"
                            className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Dismiss
                          </button>
                          {markDuplicateButton}
                        </>
                      )}

                      {dup.status === 'dismissed' && (
                        <>
                          <span
                            title="Dismissed by an admin, or automatically when a report was moved to Ongoing or Resolved"
                            className="px-3 py-1 bg-gray-100 border border-gray-200 text-gray-600 rounded-full text-xs font-black"
                          >
                            Dismissed
                          </span>
                          {reopenButton}
                          {markDuplicateButton}
                        </>
                      )}

                      {dup.status === 'confirmed' && (
                        <span className="px-3 py-1 bg-red-50 border border-red-200 text-red-700 rounded-full text-xs font-black">
                          Confirmed Duplicate
                        </span>
                      )}
                    </div>
                  </div>

                  {/* SIDE BY SIDE COMPARISON */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    
                    {/* ORIGINAL (EARLIER) REPORT */}
                    <div className="border border-gray-100 rounded-xl p-4 bg-gray-50/50">
                      <div className="text-[10px] uppercase font-black tracking-wider text-gray-400 mb-1 flex items-center justify-between">
                        <span>Primary Report #{primary.id || 'N/A'}</span>
                        {primary.status && (
                          <span className={`px-1.5 py-0.5 rounded normal-case tracking-normal font-bold ${STATUS_CHIP[primary.status] || 'bg-gray-200 text-gray-600'}`}>
                            {capitalize(primary.status)}
                          </span>
                        )}
                      </div>
                      <h4 className="font-bold text-gray-900 text-sm">{primary.description || 'Report Summary'}</h4>
                      <div className="mt-3 space-y-1 text-xs text-gray-500 font-medium">
                        <div className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 text-gray-400" /> {primary.created_at ? new Date(primary.created_at).toLocaleString() : 'Recent'}</div>
                        <div className="flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-gray-400" /> Brgy. {primary.barangay || 'Angeles City'}{primary.street ? ` · ${primary.street}` : ''}</div>
                        <div className="flex items-center gap-1.5"><Tag className="w-3.5 h-3.5 text-gray-400" /> {categoryName(primary.category)}</div>
                      </div>
                      {viewButton(primary)}
                    </div>

                    {/* CANDIDATE DUPLICATE (LATER REPORT) */}
                    <div className="border border-amber-200 rounded-xl p-4 bg-amber-50/30">
                      <div className="text-[10px] uppercase font-black tracking-wider text-amber-700 mb-1 flex items-center justify-between">
                        <span>Candidate Duplicate #{candidate.id || 'N/A'}</span>
                        {candidateStatus && (
                          <span className={`px-1.5 py-0.5 rounded normal-case tracking-normal font-bold ${STATUS_CHIP[candidateStatus] || 'bg-gray-200 text-gray-600'}`}>
                            {capitalize(candidateStatus)}
                          </span>
                        )}
                      </div>
                      <h4 className="font-bold text-gray-900 text-sm">{candidate.description || 'Duplicate Report Summary'}</h4>
                      <div className="mt-3 space-y-1 text-xs text-gray-500 font-medium">
                        <div className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 text-amber-500" /> {candidate.created_at ? new Date(candidate.created_at).toLocaleString() : 'Recent'}</div>
                        <div className="flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-amber-500" /> Brgy. {candidate.barangay || 'Angeles City'}{candidate.street ? ` · ${candidate.street}` : ''}</div>
                        <div className="flex items-center gap-1.5"><Tag className="w-3.5 h-3.5 text-amber-500" /> {categoryName(candidate.category)}</div>
                      </div>
                      {viewButton(candidate)}
                    </div>

                  </div>

                  {/* ALGORITHMIC METRIC SCORES */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4 pt-3 border-t border-gray-100 text-center">
                    <div className="bg-gray-50 rounded-lg p-2">
                      <span className="text-[10px] font-bold text-gray-400 block uppercase">Spatial Distance</span>
                      <span className="text-xs font-black text-gray-800">{Math.round(dup.distance_meters || 0)}m</span>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-2">
                      <span className="text-[10px] font-bold text-gray-400 block uppercase">Time Gap</span>
                      <span className="text-xs font-black text-gray-800">{Math.round((dup.time_difference_seconds || 0) / 60)} mins</span>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-2">
                      <span className="text-[10px] font-bold text-gray-400 block uppercase">Jaccard Text Sim</span>
                      <span className="text-xs font-black text-gray-800">{Math.round((dup.description_similarity || 0) * 100)}%</span>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-2">
                      <span className="text-[10px] font-bold text-gray-400 block uppercase">Category</span>
                      <span className="text-xs font-black text-gray-800">{categoryMatch}</span>
                    </div>
                  </div>

                </div>
              );
            })
          )}
        </div>

      </div>

      {/* REPORT INSPECTION MODAL */}
      {inspect && (() => {
        const base = inspect.base;
        const d = inspect.detail || {};
        const r = { ...base, ...d };
        const status = String(r.status || '').toLowerCase();
        const user = d.user || null;
        const residentName = user
          ? `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username
          : `${base.user?.first_name || ''} ${base.user?.last_name || ''}`.trim();
        const lat = parseFloat(r.latitude);
        const lng = parseFloat(r.longitude);
        const hasCoords = !isNaN(lat) && !isNaN(lng);
        const val = (v) => (inspect.loading ? 'Loading...' : (v || '—'));

        return (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-3 sm:p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden border border-gray-100 flex flex-col max-h-[90vh] my-auto">

              <div className="p-4 sm:p-5 border-b border-gray-100 flex items-center justify-between gap-3 bg-gray-50/50 shrink-0">
                <div>
                  <h3 className="font-black text-lg text-gray-900">Report ID #{r.id}</h3>
                  <p className="text-xs text-gray-400 font-semibold mt-0.5 flex items-center gap-2">
                    <span>{formatDateTime(r.created_at)}</span>
                    <span>•</span>
                    <span className={`px-1.5 py-0.5 rounded font-bold ${STATUS_CHIP[status] || 'bg-gray-200 text-gray-600'}`}>{capitalize(status) || '—'}</span>
                  </p>
                </div>
                <button
                  onClick={closeInspect}
                  className="p-2 rounded-lg bg-gray-200 hover:bg-gray-300 text-gray-700 cursor-pointer"
                  title="Close"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-4 sm:p-5 overflow-y-auto space-y-5">

                {inspect.error && (
                  <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px] font-semibold">
                    {inspect.error}
                  </div>
                )}

                <div>
                  <h4 className="font-black text-sm text-gray-900 mb-2">Media Attachments</h4>
                  {inspect.loading ? (
                    <div className="p-8 bg-gray-50 rounded-xl border border-gray-200 flex items-center justify-center gap-2 text-[#b32d2d] text-xs font-semibold">
                      <Loader2 className="animate-spin" size={20} /> Loading report media...
                    </div>
                  ) : d.image_url ? (
                    <div className="rounded-xl overflow-hidden border border-gray-200 max-h-72 bg-black flex items-center justify-center">
                      <img src={d.image_url} alt="Incident evidence" className="max-h-72 object-contain w-full" />
                    </div>
                  ) : d.video_thumbnail_url ? (
                    <div className="rounded-xl overflow-hidden border border-gray-200 max-h-72 bg-black flex items-center justify-center">
                      {inspect.videoUrl ? (
                        <video src={inspect.videoUrl} controls className="max-h-72 w-full object-contain" preload="metadata" />
                      ) : (
                        <div className="relative w-full flex items-center justify-center">
                          <img src={d.video_thumbnail_url} alt="Video thumbnail" className="max-h-72 w-full object-contain brightness-75" />
                          <div className="absolute flex items-center gap-1.5 bg-black/60 px-3 py-1.5 rounded-lg text-white text-xs font-bold">
                            <Video size={16} className="text-red-500" /> Loading video...
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-5 bg-gray-50 rounded-xl border border-dashed border-gray-200 flex flex-col items-center text-gray-400">
                      <ImageIcon size={24} className="mb-1 text-gray-300" />
                      <span className="text-xs font-semibold">No image or video attached.</span>
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="font-black text-sm text-gray-900 mb-2">Incident Description</h4>
                  <div className="p-3 bg-gray-50 rounded-xl border border-gray-100 text-xs text-gray-700 leading-relaxed font-medium">
                    {capitalize(r.description || '') || 'No additional description provided.'}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <h4 className="font-black text-sm text-gray-900 mb-2">Report Details</h4>
                    <div className="bg-gray-50 rounded-xl p-3 border border-gray-100 text-xs">
                      <DetailRow label="Category">{categoryName(r.category)}</DetailRow>
                      <DetailRow label="Barangay">Brgy. {r.barangay || '—'}</DetailRow>
                      <DetailRow label="Street">{r.street || '—'}</DetailRow>
                      <DetailRow label="Coordinates">{hasCoords ? `${lat.toFixed(6)}, ${lng.toFixed(6)}` : '—'}</DetailRow>
                      <DetailRow label="Ongoing At">{formatDateTime(r.ongoing_at)}</DetailRow>
                      {status === 'resolved' && <DetailRow label="Resolved At">{formatDateTime(r.resolved_at)}</DetailRow>}
                      {status === 'dismissed' && (
                        <>
                          <DetailRow label="Dismissed At">{formatDateTime(r.dismissed_at)}</DetailRow>
                          <DetailRow label="Dismissal Reason" last>{r.dismissal_reason ? prettify(r.dismissal_reason) : '—'}</DetailRow>
                        </>
                      )}
                      {status !== 'dismissed' && <DetailRow label="Created At" last>{formatDateTime(r.created_at)}</DetailRow>}
                    </div>
                    {hasCoords && (
                      <a
                        href={`https://www.google.com/maps?q=${lat},${lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block mt-2 text-[11px] font-bold text-blue-600 hover:text-blue-800 underline"
                      >
                        Open in Google Maps ↗
                      </a>
                    )}
                  </div>

                  <div>
                    <h4 className="font-black text-sm text-gray-900 mb-2">Resident Details</h4>
                    <div className="bg-gray-50 rounded-xl p-3 border border-gray-100 text-xs">
                      <DetailRow label="Name">{residentName || '—'}</DetailRow>
                      <DetailRow label="Username">{val(user?.username)}</DetailRow>
                      <DetailRow label="Email">{val(user?.email)}</DetailRow>
                      <DetailRow label="Contact Number">{val(user?.contact_number)}</DetailRow>
                      <DetailRow label="Barangay" last>{val(user?.residential_barangay ? `Brgy. ${user.residential_barangay}` : '')}</DetailRow>
                    </div>
                  </div>
                </div>

              </div>
            </div>
          </div>
        );
      })()}
    </AdminLayout>
  );
}