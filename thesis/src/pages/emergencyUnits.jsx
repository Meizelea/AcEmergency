import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Truck, 
  RefreshCw, 
  Loader2, 
  MapPin, 
  Phone, 
  ShieldCheck, 
  ShieldAlert,
  Radio,
  Eye,
  AlertCircle,
  X
} from 'lucide-react';

import AdminLayout from '../components/header';
import { fetchAllPages } from '../utils/pagination';

const getApiBaseUrl = () => {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL.replace(/\/$/, "");
  }
  return `https://api.aksyon.online`;
};

const API_BASE_URL = getApiBaseUrl();
const CACHE_KEY_UNITS = 'cache_admin_emergency_units_v1';

export default function EmergencyUnitsPage() {
  const navigate = useNavigate();

  // Load cached units or default to empty list
  const [units, setUnits] = useState(() => {
    try {
      const cached = sessionStorage.getItem(CACHE_KEY_UNITS);
      if (cached) return JSON.parse(cached) || [];
      const localCached = localStorage.getItem('cache_admin_units_v1');
      return localCached ? JSON.parse(localCached) || [] : [];
    } catch {
      return [];
    }
  });

  const [isLoading, setIsLoading] = useState(() => units.length === 0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [pageError, setPageError] = useState('');

  // Refs keep the fetch function stable (it used to depend on units.length, which
  // re-triggered the mount effect after the first load) and prevent overlapping requests.
  const hasUnitsRef = useRef(units.length > 0);
  const inFlightRef = useRef(false);
  const lastFetchRef = useRef(0);

  const token = localStorage.getItem('ac_token');

  // Helper to map unit_type codes to human labels
  const getUnitTypeLabel = (type) => {
    switch (String(type).toLowerCase()) {
      case 'fire': return 'Fire Engine';
      case 'hospital': return 'Ambulance / Medical';
      case 'police': return 'Police';
      default: return type || 'General Responder';
    }
  };

  // GET /api/emergency-units/?page_size=50 (all pages)
  const fetchEmergencyUnits = useCallback(async (silent = false) => {
    const cleanToken = (localStorage.getItem('ac_token') || '').replace(/^(Token|Bearer)\s+/i, '').trim();
    if (!cleanToken) {
      navigate('/login');
      return;
    }

    if (inFlightRef.current) return;
    inFlightRef.current = true;

    if (!silent && !hasUnitsRef.current) setIsLoading(true);
    setIsSyncing(true);

    try {
      // The directory is short, so every page is loaded (50 rows per request)
      const result = await fetchAllPages(`${API_BASE_URL}/api/emergency-units/`, {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Token ${cleanToken}`
        }
      });
      const res = { ok: result.ok, status: result.status };

      if (res.ok) {
        const list = result.results;
        hasUnitsRef.current = true;
        setUnits(list);
        try {
          sessionStorage.setItem(CACHE_KEY_UNITS, JSON.stringify(list));
        } catch {
          /* storage unavailable - ignore */
        }
        setPageError('');
      } else if (res.status === 401) {
        setPageError('Your session has expired. Please log in again.');
      } else if (res.status === 403) {
        setPageError('You do not have permission to view emergency units.');
      } else {
        setPageError(`Could not load emergency units (HTTP ${res.status}).`);
      }
    } catch (err) {
      console.error('Failed loading emergency units:', err);
      setPageError('Could not reach the server. Check your connection and try again.');
    } finally {
      lastFetchRef.current = Date.now();
      inFlightRef.current = false;
      setIsLoading(false);
      setIsSyncing(false);
    }
  }, [navigate]);

  // FETCH ON MOUNT AND WINDOW FOCUS SYNC (focus refresh at most every 30s)
  useEffect(() => {
    if (!token) {
      navigate('/login');
      return;
    }

    const hasCache = Boolean(sessionStorage.getItem(CACHE_KEY_UNITS));
    fetchEmergencyUnits(hasCache);

    const handleFocus = () => {
      if (Date.now() - lastFetchRef.current < 30000) return;
      fetchEmergencyUnits(true);
    };
    window.addEventListener('focus', handleFocus);

    return () => {
      window.removeEventListener('focus', handleFocus);
    };
  }, [token, navigate, fetchEmergencyUnits]);

  // ISOLATED REFRESH BUTTON HANDLER
  const handleLocalSync = (e) => {
    e.stopPropagation();
    e.preventDefault();
    sessionStorage.removeItem(CACHE_KEY_UNITS);
    fetchEmergencyUnits(false);
  };

  return (
    <AdminLayout>
      <div className="p-4 sm:p-6 lg:p-8 h-full overflow-y-auto bg-[#f0f0f0] font-sans flex flex-col space-y-6">
        
        {/* TOP TOOLBAR */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="bg-[#b32d2d] text-white rounded-full p-2.5 shrink-0 shadow-xs">
              <Truck size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-bold text-xl sm:text-2xl text-gray-900">Emergency Units Directory</h2>
                <span className="bg-gray-200 text-gray-700 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md flex items-center gap-1">
                  <Eye size={12} /> Read-Only Directory
                </span>
              </div>
              <p className="text-xs text-gray-500 font-medium">Active emergency responder stations and dispatch units</p>
            </div>
          </div>

          <button 
            type="button"
            onClick={handleLocalSync}
            disabled={isSyncing}
            className="w-full sm:w-auto bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-xs transition-all active:scale-95 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={isSyncing ? "animate-spin text-[#b32d2d]" : ""} /> 
            {isSyncing ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {pageError && (
          <div className="p-3 rounded-lg text-xs font-semibold flex items-center gap-2 border bg-red-50 text-red-700 border-red-200 shrink-0">
            <AlertCircle size={16} className="shrink-0" />
            <span className="flex-1">{pageError}</span>
            <X size={16} className="cursor-pointer shrink-0" onClick={() => setPageError('')} />
          </div>
        )}

        {/* EMERGENCY UNITS DIRECTORY TABLE CONTAINER */}
        <div className="bg-white rounded-xl border border-gray-300 shadow-xs overflow-hidden flex-1 flex flex-col min-h-0">
          <div className="px-4 sm:px-6 py-4 border-b border-gray-200 bg-gray-50/50 flex justify-between items-center shrink-0">
            <h3 className="font-bold text-sm sm:text-base text-gray-900 flex items-center gap-2">
              <Radio size={16} className="text-[#b32d2d]" /> Registered Responder Stations
            </h3>
            <span className="text-xs text-gray-900 font-black">
              {units.length} Total Registered Units
            </span>
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse min-w-[650px]">
              <thead>
                <tr className="bg-[#f8f9fa] border-b-2 border-gray-200 text-gray-800 text-xs font-black uppercase tracking-wider select-none">
                  <th className="py-3.5 px-6">UNIT / STATION NAME</th>
                  <th className="py-3.5 px-6">UNIT TYPE</th>
                  <th className="py-3.5 px-6">LOCATION / ADDRESS</th>
                  <th className="py-3.5 px-6">CONTACT NUMBER</th>
                  <th className="py-3.5 px-6 text-right">STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {isLoading ? (
                  <tr>
                    <td colSpan="5" className="py-12 text-center text-gray-400 font-bold">
                      <Loader2 className="animate-spin inline mr-2 text-[#b32d2d]" size={18} />
                      Loading emergency unit directory...
                    </td>
                  </tr>
                ) : units.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="py-12 text-center text-gray-400 font-medium">
                      No emergency responder units registered in database.
                    </td>
                  </tr>
                ) : (
                  units.map((unit, index) => {
                    const isActive = unit.is_active !== undefined 
                      ? Boolean(unit.is_active) 
                      : String(unit.status || 'ACTIVE').toUpperCase() === 'ACTIVE';

                    return (
                      <tr key={unit.id || index} className="hover:bg-gray-50/80 transition-colors select-none">
                        <td className="py-4 px-6 font-bold text-gray-900 flex items-center gap-2">
                          <Truck size={16} className="text-[#b32d2d] shrink-0" />
                          {unit.name || unit.station_name || 'Emergency Base Unit'}
                        </td>
                        <td className="py-4 px-6 font-semibold text-gray-700">
                          <span className="px-2.5 py-1 bg-gray-100 border border-gray-200 rounded-md text-[10px] font-bold">
                            {getUnitTypeLabel(unit.unit_type || unit.type)}
                          </span>
                        </td>
                        <td className="py-4 px-6 font-medium text-gray-600">
                          <div className="flex items-center gap-1.5">
                            <MapPin size={13} className="text-gray-400 shrink-0" />
                            <span>{unit.address || unit.barangay || unit.location || 'Angeles City'}</span>
                          </div>
                          {unit.latitude && unit.longitude && (
                            <div className="text-[10px] text-gray-400 font-mono pl-4 mt-0.5">
                              {unit.latitude}, {unit.longitude}
                            </div>
                          )}
                        </td>
                        <td className="py-4 px-6 font-bold text-gray-800">
                          <div className="flex items-center gap-1.5">
                            <Phone size={13} className="text-emerald-600 shrink-0" />
                            <span>{unit.contact_number || unit.phone || 'N/A'}</span>
                          </div>
                        </td>
                        <td className="py-4 px-6 text-right">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${
                            isActive
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border border-amber-200'
                          }`}>
                            {isActive ? <ShieldCheck size={12} /> : <ShieldAlert size={12} />}
                            {isActive ? 'Active' : 'Disabled'}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

      </div>
    </AdminLayout>
  );
}